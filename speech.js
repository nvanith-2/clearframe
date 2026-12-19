import { SAMPLE_RATE } from './audio.js';
import { GtcrnProcessor, loadGtcrnModule } from './vendor/gtcrn/index.js';
import { initSync, df_create, df_get_frame_length, df_process_frame } from './vendor/deepfilternet/df.js';

async function fetchBinary(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url.pathname}.`);
  return new Uint8Array(await response.arrayBuffer());
}

// Pad the last frame and flush the full model delay, including any partial frame.
function runFrames(samples, frameSize, delay, process) {
  const frame = new Float32Array(frameSize);
  const output = new Float32Array(samples.length);
  for (let start = 0; start < samples.length + delay; start += frameSize) {
    frame.fill(0);
    frame.set(samples.subarray(start, start + frameSize));
    const result = process(frame);
    const offset = start - delay;
    if (offset + frameSize <= 0) continue;
    output.set(result.subarray(Math.max(0, -offset), samples.length - offset), Math.max(0, offset));
  }
  return output;
}

async function loadDeepFilter(read) {
  const [wasm, weights] = await Promise.all([
    read(new URL('./vendor/deepfilternet/df_bg.wasm', import.meta.url)),
    read(new URL('./vendor/deepfilternet/DeepFilterNet3_onnx.bin', import.meta.url)),
  ]);
  const module = await WebAssembly.compile(wasm);
  return samples => {
    initSync(module);
    const state = df_create(weights, 100);
    const hop = df_get_frame_length(state);
    if (hop !== 480) throw new Error('Unexpected DeepFilterNet frame size.');
    // One analysis hop and two look-ahead hops in the bundled 48 kHz model.
    return runFrames(samples, hop, 3 * hop, frame => df_process_frame(state, frame));
  };
}

async function loadGtcrn(read) {
  const wasmBinary = await read(new URL('./vendor/gtcrn/gtcrn.wasm', import.meta.url));
  const module = await loadGtcrnModule({ wasmBinary });
  return samples => {
    const processor = new GtcrnProcessor(module, { sampleRate: SAMPLE_RATE });
    try {
      // The pinned 48 kHz adapter adds 122 samples of resampler delay to one 768-sample hop.
      return runFrames(samples, processor.frameSize, 890, frame => processor.process(frame));
    } finally {
      processor.destroy();
    }
  };
}

// Restore speech level using the loudest voiced blocks, without matching the
// input's noise floor. Smooth the boost across quiet syllables and cap peaks.
function restoreLevel(samples, filtered) {
  const block = SAMPLE_RATE / 20;
  const levels = new Float32Array(Math.ceil(samples.length / block));
  let maxLevel = 0;
  for (let i = 0; i < levels.length; i++) {
    const end = Math.min((i + 1) * block, samples.length);
    let energy = 0;
    for (let j = i * block; j < end; j++) energy += filtered[j] ** 2;
    levels[i] = Math.sqrt(energy / block);
    maxLevel = Math.max(maxLevel, levels[i]);
  }
  if (!Number.isFinite(maxLevel)) throw new Error('Audio processing failed. Try General noise.');
  if (maxLevel === 0) return filtered;

  let originalEnergy = 0;
  let voiceEnergy = 0;
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] <= maxLevel * 0.4) continue;
    voiceEnergy += levels[i] ** 2 * block;
    const end = Math.min((i + 1) * block, samples.length);
    for (let j = i * block; j < end; j++) originalEnergy += samples[j] ** 2;
  }
  const makeup = Math.min(1.32, Math.max(1, Math.sqrt(originalEnergy / voiceEnergy)));
  const gains = levels.map((level, i) => {
    const local = Math.max(level, levels[i - 1] ?? 0, levels[i + 1] ?? 0, 1e-7);
    return makeup * Math.min(1.52, Math.max(1, (0.5 * maxLevel / local) ** 0.2));
  });
  let peak = 0;
  for (let i = 0; i < filtered.length; i++) {
    const position = Math.max(0, i / block - 0.5);
    const index = Math.floor(position);
    const next = gains[index + 1] ?? gains[index];
    filtered[i] *= gains[index] + (next - gains[index]) * (position - index);
    peak = Math.max(peak, Math.abs(filtered[i]));
  }
  if (peak > 0.99) {
    for (let i = 0; i < filtered.length; i++) filtered[i] *= 0.99 / peak;
  }
  return filtered;
}

export async function loadSpeech(read = fetchBinary) {
  const [deep, gt] = await Promise.allSettled([loadDeepFilter(read), loadGtcrn(read)]);
  if (!deep.value && !gt.value) throw new Error('Voice models unavailable. Try General noise.');
  const method = [deep.value && 'DeepFilterNet3', gt.value && 'GTCRN'].filter(Boolean).join(' + ');
  function denoise(samples) {
    // Both models start with the original. Feeding one model's output into
    // another can suppress the same quiet sound twice.
    const fullBand = deep.value?.(samples);
    const speech = gt.value?.(samples);
    if (fullBand && speech) {
      for (let i = 0; i < samples.length; i++) fullBand[i] = 0.6 * fullBand[i] + 0.4 * speech[i];
    }
    return restoreLevel(samples, fullBand ?? speech);
  }
  return { denoise, method };
}
