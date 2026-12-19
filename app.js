import { DEFAULT_STRENGTH, encodeWav, mixEnhancement, mixNoise, NOISE_PROFILE_LENGTH, SAMPLE_RATE } from './audio.js';

const MAX_SECONDS = 90;
const MAX_BYTES = 30_000_000;
const SAMPLE_URL = new URL('./samples/speech-32.wav', import.meta.url);

const elements = Object.fromEntries([
  'file', 'sample', 'dropzone', 'asset', 'asset-name', 'asset-detail', 'status',
  'play', 'seek', 'elapsed', 'duration', 'original', 'cleaned', 'download', 'processing',
  'original-wave', 'cleaned-wave', 'original-track', 'cleaned-track',
  'mode', 'steady-option', 'profile-controls', 'capture', 'method',
  'strength', 'strength-value', 'repeat-warning',
].map(id => [id, document.getElementById(id)]));
const tracks = document.querySelector('.tracks');

let operation;
let clip = { original: null, cleaned: null };
let version = 'original';
let downloadUrl;
let context;
let player;
let position = 0;
let playRequest = 0;
let animation;

function status(message, isError = false) {
  elements.status.textContent = message;
  elements.status.dataset.error = String(isError);
}

async function decodeAudio(bytes) {
  const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  let decoded;
  try {
    decoded = await decoder.decodeAudioData(bytes);
  } catch {
    throw new Error('Your browser could not open this audio. Try exporting it as WAV or MP3.');
  }
  if (!decoded.length || decoded.length > MAX_SECONDS * SAMPLE_RATE) {
    throw new Error('Choose an audio clip up to 90 seconds long.');
  }
  if (decoded.numberOfChannels === 1) return decoded.getChannelData(0);

  const mono = new Float32Array(decoded.length);
  for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
    const samples = decoded.getChannelData(channel);
    for (let i = 0; i < mono.length; i++) mono[i] += samples[i] / decoded.numberOfChannels;
  }
  return mono;
}

function enhance(samples, mode, profileStart, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./denoise.worker.js', import.meta.url), { type: 'module' });
    const cancel = () => finish(reject, signal.reason);
    const timer = setTimeout(() => finish(reject, new Error('Processing timed out. Try General noise or a shorter clip.')), 120_000);
    function finish(callback, value) {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      worker.terminate();
      callback(value);
    }
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.error) finish(reject, new Error(data.error));
      else finish(resolve, data);
    };
    worker.onerror = () => finish(reject, new Error('The audio processor could not start. Reload the page and try again.'));
    const buffer = samples.slice().buffer;
    worker.postMessage({ buffer, mode, profileStart }, [buffer]);
  });
}

function selectFile(file) {
  if (file) void loadClip(file);
}

function beginOperation() {
  operation?.abort();
  operation = new AbortController();
  return operation.signal;
}

function clearEnhancement() {
  clip.filtered = null;
  clip.cleaned = null;
  elements.method.textContent = '—';
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = undefined;
  elements.download.removeAttribute('href');
  elements.download.removeAttribute('download');
  elements.download.setAttribute('aria-disabled', 'true');
  elements.processing.textContent = '—';
}

async function loadClip(file) {
  const signal = beginOperation();
  stopPlayback();
  position = 0;
  version = 'original';
  clip = { original: null, cleaned: null, isSample: !file };
  const label = file ? file.name : 'Speech with fan noise';
  const source = file ? 'Local file' : 'Sample clip';
  clearEnhancement();
  elements['asset-name'].textContent = label;
  elements['asset-name'].title = label;
  elements['asset-detail'].textContent = source;
  elements.asset.hidden = false;
  elements['repeat-warning'].hidden = true;
  elements.mode.value = 'voice';
  resetStrength();
  updateControls();
  renderWaves();
  status(file ? 'Reading your recording…' : 'Loading sample clip…');

  try {
    let bytes;
    if (file) {
      if (!file.size) throw new Error('This file is empty. Choose another recording.');
      if (file.size > MAX_BYTES) throw new Error('This file exceeds 30 MB. Choose a smaller recording.');
      bytes = await file.arrayBuffer();
    } else {
      const response = await fetch(SAMPLE_URL, { signal });
      if (!response.ok) throw new Error('The sample clip could not load. Choose a local audio file.');
      bytes = await response.arrayBuffer();
    }
    if (signal.aborted) return;
    const decoded = await decodeAudio(bytes);
    if (signal.aborted) return;
    clip.original = file ? decoded : mixNoise(decoded, 'Fan', 0, 3502).noisy;
    clip.stem = file ? file.name.replace(/\.[^.]+$/, '') || 'audio' : 'clearframe-sample';
    elements['asset-detail'].textContent = `${duration().toFixed(1)} s · ${source}`;
    elements['repeat-warning'].hidden = !/-(enhanced|voice-clarity)(?:\s*\(\d+\))?$/i.test(clip.stem);
    void processClip(elements.mode.value, 0);
  } catch (error) {
    if (!signal.aborted) status(error.message || 'Could not read this audio.', true);
  }
}

function resetProcessing() {
  const signal = beginOperation();
  stopPlayback();
  version = 'original';
  clearEnhancement();
  updateControls();
  renderWaves();
  return signal;
}

async function processClip(mode, profileStart) {
  const signal = resetProcessing();
  status(mode === 'voice' ? 'Enhancing speech on this device…' : 'Removing background noise…');
  try {
    const result = await enhance(clip.original, mode, profileStart, signal);
    if (signal.aborted) return;
    clip.filtered = result.samples;
    elements.method.textContent = result.method;
    elements.processing.textContent = result.elapsed < 1000
      ? `${Math.round(result.elapsed)} ms` : `${(result.elapsed / 1000).toFixed(2)} s`;
    applyStrength(!player);
    status(result.fallback ? 'Voice clarity unavailable. Used RNNoise instead.' : 'Enhanced audio is ready.');
  } catch (error) {
    if (!signal.aborted) status(error.message || 'Could not process this audio.', true);
  }
}

function showStrength() {
  const label = `${elements.strength.value}%`;
  elements['strength-value'].value = label;
  elements.strength.setAttribute('aria-valuetext', label);
}

function resetStrength() {
  elements.strength.value = elements.mode.value === 'voice' ? DEFAULT_STRENGTH : 100;
  showStrength();
}

function applyStrength(preview) {
  if (!clip.filtered) return;
  const resume = preview && Boolean(player);
  if (preview) {
    stopPlayback();
    version = 'cleaned';
  }
  clip.cleaned = mixEnhancement(clip.original, clip.filtered, elements.strength.valueAsNumber);
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  const suffix = { steady: 'steady-enhanced', voice: 'voice-clarity', general: 'enhanced' }[elements.mode.value];
  downloadUrl = URL.createObjectURL(new Blob([encodeWav(clip.cleaned)], { type: 'audio/wav' }));
  elements.download.href = downloadUrl;
  elements.download.download = `${clip.stem}-${suffix}.wav`;
  elements.download.removeAttribute('aria-disabled');
  updateControls();
  renderWaves();
  if (resume) void startPlayback();
}

function selectNoiseMode() {
  if (!clip.original) return;
  resetStrength();
  if (elements.mode.value !== 'steady' || clip.isSample) {
    void processClip(elements.mode.value, 0);
    return;
  }
  resetProcessing();
  status('Choose a noise-only section to start.');
}

function captureNoiseProfile() {
  const time = player ? context.currentTime - player.startedAt : position;
  const profileStart = Math.max(0, Math.round(time * SAMPLE_RATE));
  if (!clip.original || profileStart + NOISE_PROFILE_LENGTH > clip.original.length) {
    status('Move the playback slider earlier so at least 0.35 seconds remain.', true);
    return;
  }
  void processClip('steady', profileStart);
}

function duration() {
  return (clip.original?.length ?? 0) / SAMPLE_RATE;
}

function timestamp(seconds) {
  const tenths = Math.floor(seconds * 10);
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}

function updateControls() {
  const steady = elements.mode.value === 'steady';
  elements.mode.disabled = !clip.original;
  elements['steady-option'].disabled = (clip.original?.length ?? 0) < NOISE_PROFILE_LENGTH;
  elements['profile-controls'].hidden = !clip.original || !steady;
  elements.strength.disabled = !clip.filtered;
  elements.play.disabled = !clip.original;
  elements.seek.disabled = !clip.original;
  elements.seek.max = duration() || 1;
  elements.original.disabled = !clip.original;
  elements.cleaned.disabled = !clip.cleaned;
  for (const type of ['original', 'cleaned']) {
    elements[type].setAttribute('aria-pressed', String(version === type));
    elements[`${type}-track`].dataset.active = String(version === type);
  }
  elements.duration.textContent = timestamp(duration());
  updatePosition();
}

function updatePosition() {
  const time = player ? Math.min(duration(), context.currentTime - player.startedAt) : position;
  const clock = timestamp(time);
  elements.seek.value = time;
  elements.seek.setAttribute('aria-valuetext', `${clock} of ${timestamp(duration())}`);
  elements.elapsed.textContent = clock;
  tracks.style.setProperty('--position', `${duration() ? time / duration() * 100 : 0}%`);
  tracks.dataset.seeked = String(time > 0);
  if (player) {
    cancelAnimationFrame(animation);
    animation = requestAnimationFrame(updatePosition);
  }
}

function updatePlayButton(playing) {
  elements.play.dataset.playing = String(playing);
  elements.play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
}

function stopPlayback() {
  playRequest++;
  cancelAnimationFrame(animation);
  if (player) {
    position = Math.min(duration(), context.currentTime - player.startedAt);
    player.source.onended = null;
    player.source.stop();
    player.source.disconnect();
    player = undefined;
  }
  updatePlayButton(false);
}

async function startPlayback() {
  const request = ++playRequest;
  if (!clip[version]) return;
  try {
    context ??= new AudioContext();
    if (context.state !== 'running') await context.resume();
    if (request !== playRequest) return;

    const samples = clip[version];
    const buffer = context.createBuffer(1, samples.length, SAMPLE_RATE);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    if (position >= duration()) position = 0;
    const now = context.currentTime;
    source.start(now, position);
    player = { source, startedAt: now - position };
    source.onended = () => {
      source.disconnect();
      player = undefined;
      position = 0;
      cancelAnimationFrame(animation);
      updatePlayButton(false);
      updatePosition();
    };
    updatePlayButton(true);
    updatePosition();
  } catch {
    if (request === playRequest) status('Audio playback could not start. Try pressing Play again.', true);
  }
}

function selectVersion(next) {
  if (!clip[next] || version === next) return;
  const wasPlaying = Boolean(player);
  stopPlayback();
  version = next;
  updateControls();
  if (wasPlaying) void startPlayback();
}

function renderWaves() {
  let peak = 0.025;
  for (const samples of [clip.original, clip.cleaned]) {
    if (!samples) continue;
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  }
  drawWave(elements['original-wave'], clip.original, peak, '#7c8b80');
  drawWave(elements['cleaned-wave'], clip.cleaned, peak, '#388561');
}

function drawWave(canvas, samples, peak, color) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width === 0 || height === 0) return;
  const density = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  const pen = canvas.getContext('2d');
  pen.scale(density, density);
  pen.fillStyle = '#cbd6cb';
  pen.fillRect(0, height / 2, width, 1);
  if (!samples) return;
  const columns = Math.min(samples.length, Math.max(1, Math.floor(width / 3)));
  const columnWidth = width / columns;
  pen.fillStyle = color;
  for (let col = 0; col < columns; col++) {
    const start = Math.floor(col * samples.length / columns);
    const end = Math.floor((col + 1) * samples.length / columns);
    let magnitude = 0;
    for (let i = start; i < end; i++) magnitude = Math.max(magnitude, Math.abs(samples[i]));
    const amplitude = Math.max(1, (magnitude / peak) * height * 0.47);
    pen.fillRect(col * columnWidth + 0.5, height / 2 - amplitude, Math.min(2, columnWidth), amplitude * 2);
  }
}

elements.file.onchange = () => {
  selectFile(elements.file.files[0]);
  elements.file.value = '';
};
elements.sample.onclick = () => void loadClip();
elements.mode.onchange = selectNoiseMode;
elements.strength.oninput = showStrength;
elements.strength.onchange = () => applyStrength(true);
elements.capture.onclick = captureNoiseProfile;
elements.dropzone.ondragover = event => {
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  elements.dropzone.classList.add('over');
};
elements.dropzone.ondragleave = event => {
  if (!elements.dropzone.contains(event.relatedTarget)) elements.dropzone.classList.remove('over');
};
elements.dropzone.ondrop = event => {
  event.preventDefault();
  elements.dropzone.classList.remove('over');
  selectFile(event.dataTransfer.files[0]);
};
elements.play.onclick = () => {
  if (player) {
    stopPlayback();
    updatePosition();
  } else {
    void startPlayback();
  }
};
elements.seek.oninput = () => {
  const wasPlaying = Boolean(player);
  stopPlayback();
  position = Number(elements.seek.value);
  updatePosition();
  if (wasPlaying && position < duration()) void startPlayback();
};
elements.original.onclick = () => selectVersion('original');
elements.cleaned.onclick = () => selectVersion('cleaned');
resetStrength();
updateControls();
new ResizeObserver(renderWaves).observe(tracks);
