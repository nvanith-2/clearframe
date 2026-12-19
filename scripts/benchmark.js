import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_STRENGTH, encodeWav, FRAME_SIZE, mixEnhancement, mixNoise, NOISE_TYPES, PRE_ROLL, SAMPLE_RATE, siSdr } from '../audio.js';
import { loadSpeech } from '../speech.js';
import { loadRnnoise } from '../rnnoise.js';
import { reduceSteadyNoise } from '../steady-noise.js';
import { readFixture } from './fixtures.js';

function rms(samples, offset, length) {
  let total = 0;
  for (let i = offset; i < offset + length; i++) total += samples[i] ** 2;
  return Math.sqrt(total / length);
}

function noiseGate(samples) {
  const threshold = rms(samples, 0, PRE_ROLL) * 1.5;
  const output = new Float32Array(samples.length);
  let gain = 0.12;
  for (let i = 0; i < samples.length; i += FRAME_SIZE) {
    const length = Math.min(FRAME_SIZE, samples.length - i);
    const target = rms(samples, i, length) >= threshold ? 1 : 0.12;
    for (let j = 0; j < length; j++) {
      gain += (target - gain) * (target > gain ? 0.009 : 0.0008);
      output[i + j] = samples[i + j] * gain;
    }
  }
  return output;
}

const denoise = await loadRnnoise(readFile);
const voice = await loadSpeech(readFile);
if (voice.method !== 'DeepFilterNet3 + GTCRN') throw new Error('Benchmark requires both voice models.');
const cases = [];
const exportDir = process.argv.includes('--eval-wavs') && process.argv[process.argv.indexOf('--eval-wavs') + 1];
for (const [speaker, id] of [32, 96, 160].entries()) {
  const speech = await readFixture(id);
  denoise(speech.subarray(0, SAMPLE_RATE)); // Warm up the Wasm module before timing this speaker.
  for (const [noiseIndex, noise] of NOISE_TYPES.entries()) {
    const seed = 3502 + speaker * 100 + noiseIndex;
    for (const snr of [-5, 0, 5]) {
      const { clean, noisy } = mixNoise(speech, noise, snr, seed);
      const gated = noiseGate(noisy);
      const started = performance.now();
      const enhanced = denoise(noisy);
      const realtimeFactor = (performance.now() - started) * SAMPLE_RATE / (1000 * noisy.length);
      const steady = reduceSteadyNoise(noisy, 0);
      const voiceStart = performance.now();
      const clarity = mixEnhancement(noisy, voice.denoise(noisy), DEFAULT_STRENGTH);
      const voiceFactor = (performance.now() - voiceStart) * SAMPLE_RATE / (1000 * noisy.length);
      if (exportDir) {
        for (const [name, samples] of Object.entries({ clean, noisy, rnnoise: enhanced, steady, clarity })) {
          const path = join(exportDir, `${id}-${noise}-${snr}-${name}.wav`);
          await writeFile(path, new Uint8Array(encodeWav(samples)), { flag: 'wx' });
        }
      }
      const input = siSdr(noisy, clean);
      cases.push({
        clip: id, noise, snr, input,
        gateGain: siSdr(gated, clean) - input,
        rnnoiseGain: siSdr(enhanced, clean) - input,
        steadyGain: siSdr(steady, clean) - input,
        clarityGain: siSdr(clarity, clean) - input,
        voiceFactor,
        realtimeFactor,
      });
    }
  }
}

function mean(rows, property) {
  return rows.reduce((sum, row) => sum + row[property], 0) / rows.length;
}

const totals = [...NOISE_TYPES, 'All'].map(noise => {
  const subset = noise === 'All' ? cases : cases.filter(row => row.noise === noise);
  return {
    noise,
    cases: subset.length,
    'Gate Δ SI-SDR (dB)': mean(subset, 'gateGain').toFixed(2),
    'RNNoise Δ SI-SDR (dB)': mean(subset, 'rnnoiseGain').toFixed(2),
    'Steady Δ SI-SDR (dB)': mean(subset, 'steadyGain').toFixed(2),
    'Voice clarity Δ SI-SDR (dB)': mean(subset, 'clarityGain').toFixed(2),
    'Voice clarity mean RTF': mean(subset, 'voiceFactor').toFixed(3),
  };
});
const worst = cases.reduce((first, next) => next.clarityGain < first.clarityGain ? next : first);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ sampleRate: SAMPLE_RATE, cases, totals, worst }, null, 2));
} else {
  console.table(totals);
  const demo = cases.find(row => row.clip === 32 && row.noise === 'Fan' && row.snr === 0);
  console.log(`Built-in demo gains: +${demo.rnnoiseGain.toFixed(2)} dB RNNoise, +${demo.steadyGain.toFixed(2)} dB Steady noise, +${demo.clarityGain.toFixed(2)} dB Voice clarity`);
  console.log(`Lowest Voice clarity gain: ${worst.clarityGain.toFixed(2)} dB (${worst.noise}, ${worst.snr} dB mixture, clip ${worst.clip})`);
}
