import { NOISE_PROFILE_LENGTH, SAMPLE_RATE } from './audio.js';

const WINDOW_SIZE = 4096;
const HOP = WINDOW_SIZE / 4;
const BINS = WINDOW_SIZE / 2 + 1;
const LEVEL_BLOCK = SAMPLE_RATE / 50;
const window = Float64Array.from({ length: WINDOW_SIZE }, (_, i) =>
  0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW_SIZE));
const cosines = Float64Array.from({ length: BINS }, (_, i) => Math.cos(-2 * Math.PI * i / WINDOW_SIZE));
const sines = Float64Array.from({ length: BINS }, (_, i) => Math.sin(-2 * Math.PI * i / WINDOW_SIZE));
const reversed = new Uint16Array(WINDOW_SIZE);
for (let i = 1; i < WINDOW_SIZE; i++) {
  reversed[i] = (reversed[i >> 1] >> 1) | ((i & 1) * (WINDOW_SIZE / 2));
}

function transform(real, imaginary, inverse = false) {
  for (let i = 1; i < WINDOW_SIZE; i++) {
    const j = reversed[i];
    if (j <= i) continue;
    [real[i], real[j]] = [real[j], real[i]];
    [imaginary[i], imaginary[j]] = [imaginary[j], imaginary[i]];
  }

  for (let width = 2; width <= WINDOW_SIZE; width *= 2) {
    const half = width / 2;
    const stride = WINDOW_SIZE / width;
    for (let start = 0; start < WINDOW_SIZE; start += width) {
      for (let offset = 0; offset < half; offset++) {
        const left = start + offset;
        const right = left + half;
        const angle = offset * stride;
        const cosine = cosines[angle];
        const sine = inverse ? -sines[angle] : sines[angle];
        const r = cosine * real[right] - sine * imaginary[right];
        const y = cosine * imaginary[right] + sine * real[right];
        real[right] = real[left] - r;
        imaginary[right] = imaginary[left] - y;
        real[left] += r;
        imaginary[left] += y;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < WINDOW_SIZE; i++) real[i] /= WINDOW_SIZE;
  }
}

function analyze(samples, start, real, imaginary) {
  for (let i = 0; i < WINDOW_SIZE; i++) real[i] = (samples[start + i] ?? 0) * window[i];
  imaginary.fill(0);
  transform(real, imaginary);
}

function rms(samples, start, end) {
  let power = 0;
  for (let i = start; i < end; i++) power += samples[i] ** 2;
  return Math.sqrt(power / (end - start));
}

export function reduceSteadyNoise(samples, profileStart) {
  const profileEnd = profileStart + NOISE_PROFILE_LENGTH;
  if (!Number.isInteger(profileStart) || profileStart < 0 || profileEnd > samples.length) {
    throw new RangeError('Choose a 0.35-second noise-only section within the clip.');
  }
  if (rms(samples, profileStart, profileEnd) < 1e-4) {
    throw new Error('That section is nearly silent. Choose a section with audible background noise.');
  }

  const real = new Float64Array(WINDOW_SIZE);
  const imaginary = new Float64Array(WINDOW_SIZE);
  const noisePower = new Float64Array(BINS);
  let frames = 0;
  for (let start = profileStart; start + WINDOW_SIZE <= profileEnd; start += HOP) {
    analyze(samples, start, real, imaginary);
    for (let i = 0; i < BINS; i++) noisePower[i] += real[i] ** 2 + imaginary[i] ** 2;
    frames++;
  }
  for (let i = 0; i < BINS; i++) noisePower[i] /= frames;

  const output = new Float32Array(samples.length);
  const normalization = new Float32Array(samples.length);
  const smoothedPower = new Float64Array(noisePower);
  // Overlap windowed frames to keep the same sample count and playback position.
  for (let start = -WINDOW_SIZE + HOP; start < samples.length; start += HOP) {
    analyze(samples, start, real, imaginary);
    for (let i = 0; i < BINS; i++) {
      const power = real[i] ** 2 + imaginary[i] ** 2;
      smoothedPower[i] = 0.45 * smoothedPower[i] + 0.55 * power;
      const gain = Math.max(0.06, 1 - 1.6 * noisePower[i] / Math.max(1e-10, smoothedPower[i]));
      real[i] *= gain;
      imaginary[i] *= gain;
      if (i > 0 && i < WINDOW_SIZE / 2) {
        real[WINDOW_SIZE - i] *= gain;
        imaginary[WINDOW_SIZE - i] *= gain;
      }
    }
    transform(real, imaginary, true);
    for (let i = Math.max(0, -start); i < WINDOW_SIZE && start + i < samples.length; i++) {
      output[start + i] += real[i] * window[i];
      normalization[start + i] += window[i] ** 2;
    }
  }
  for (let i = 0; i < samples.length; i++) output[i] /= normalization[i];

  attenuateGaps(output, profileStart, profileEnd);
  return output;
}

function attenuateGaps(samples, profileStart, profileEnd) {
  const profileLevels = [];
  // Leave a block at each profile edge so the floor is less sensitive to adjacent speech.
  for (let start = profileStart + LEVEL_BLOCK; start + 2 * LEVEL_BLOCK <= profileEnd; start += LEVEL_BLOCK) {
    profileLevels.push(rms(samples, start, start + LEVEL_BLOCK));
  }
  profileLevels.sort((a, b) => a - b);
  const floor = Math.max(1e-6, profileLevels[Math.floor(profileLevels.length * 0.8)]);
  const levels = [];
  for (let start = 0; start < samples.length; start += LEVEL_BLOCK) {
    levels.push(rms(samples, start, Math.min(start + LEVEL_BLOCK, samples.length)));
  }
  let gain = 0.1;
  for (let i = 0; i < samples.length; i++) {
    const block = Math.floor(i / LEVEL_BLOCK);
    const level = Math.max(levels[block], levels[block + 1] ?? 0);
    const speech = Math.max(0, Math.min(1, (level / floor - 1.15) / 1.4));
    const targetGain = 0.1 + 0.9 * speech;
    gain += (targetGain - gain) * (targetGain > gain ? 0.02 : 0.003);
    samples[i] = Math.max(-1, Math.min(1, samples[i] * gain));
  }
}
