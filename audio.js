export const SAMPLE_RATE = 48_000;
export const DEFAULT_STRENGTH = 95;
export const FRAME_SIZE = 480;
export const PRE_ROLL = SAMPLE_RATE * 0.4;
export const NOISE_PROFILE_LENGTH = SAMPLE_RATE * 0.35;
export const NOISE_TYPES = ['Fan', 'Typing', 'Traffic'];

export function mixEnhancement(original, filtered, strength) {
  if (original.length !== filtered.length || !(strength >= 0 && strength <= 100)) {
    throw new RangeError('Expected aligned audio and a strength between 0 and 100.');
  }
  const wet = strength / 100;
  const output = new Float32Array(original.length);
  for (let i = 0; i < output.length; i++) {
    output[i] = Math.max(-1, Math.min(1, original[i] * (1 - wet) + filtered[i] * wet));
  }
  return output;
}

export function mixNoise(speech, kind, targetSnr, seed) {
  const clean = new Float32Array(speech.length + PRE_ROLL * 2);
  clean.set(speech, PRE_ROLL);
  const noise = new Float32Array(clean.length);
  let low = 0;
  let envelope = 0;
  let speechPower = 0;
  let noisePower = 0;

  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    const white = seed / 2 ** 31 - 1;
    const time = i / SAMPLE_RATE;
    if (kind === 'Fan') {
      low = 0.94 * low + 0.06 * white;
      noise[i] = low + 0.09 * white + 0.11 * Math.sin(2 * Math.PI * 121 * time);
    } else if (kind === 'Typing') {
      envelope = white > 0.9998 ? 0.7 + white / 3 : envelope * 0.9987;
      noise[i] = (0.028 + envelope) * white;
    } else if (kind === 'Traffic') {
      low = 0.992 * low + 0.008 * white;
      noise[i] = (0.65 + 0.35 * Math.sin(2 * Math.PI * 0.37 * time)) * (low + 0.07 * white);
    } else {
      throw new RangeError(`Unknown noise type: ${kind}`);
    }
    // Set the mixture SNR over the speech excerpt, excluding the added noise-only margins.
    if (i >= PRE_ROLL && i < PRE_ROLL + speech.length) {
      speechPower += clean[i] ** 2;
      noisePower += noise[i] ** 2;
    }
  }

  const ratio = Math.sqrt(speechPower / (noisePower * 10 ** (targetSnr / 10)));
  const noisy = new Float32Array(clean.length);
  let peak = 0;
  for (let i = 0; i < noisy.length; i++) {
    noisy[i] = clean[i] + ratio * noise[i];
    peak = Math.max(peak, Math.abs(noisy[i]), Math.abs(clean[i]));
  }
  const gain = peak > 0.95 ? 0.95 / peak : 1;
  for (let i = 0; i < noisy.length; i++) {
    noisy[i] *= gain;
    clean[i] *= gain;
  }
  return { clean, noisy };
}

export function siSdr(estimate, reference) {
  if (estimate.length !== reference.length || reference.length === 0) {
    throw new RangeError('SI-SDR requires aligned signals of equal length');
  }
  let energy = 0;
  let correlation = 0;
  for (let i = 0; i < reference.length; i++) {
    energy += reference[i] ** 2;
    correlation += reference[i] * estimate[i];
  }
  if (energy === 0 || correlation === 0) return -Infinity;

  const scale = correlation / energy;
  let error = 0;
  for (let i = 0; i < reference.length; i++) {
    error += (estimate[i] - scale * reference[i]) ** 2;
  }
  return 10 * Math.log10(scale ** 2 * energy / error);
}

export function encodeWav(samples) {
  const wav = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(wav);
  const tag = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  tag(0, 'RIFF');
  view.setUint32(4, wav.byteLength - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32_768 : 32_767)), true);
  }
  return wav;
}
