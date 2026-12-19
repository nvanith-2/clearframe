import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { DEFAULT_STRENGTH, encodeWav, FRAME_SIZE, mixEnhancement, mixNoise, NOISE_PROFILE_LENGTH, PRE_ROLL, SAMPLE_RATE, siSdr } from '../audio.js';
import { loadSpeech } from '../speech.js';
import { loadRnnoise } from '../rnnoise.js';
import { reduceSteadyNoise } from '../steady-noise.js';
import { readFixture } from './fixtures.js';

test('WAV export preserves sample count and writes signed little-endian PCM', () => {
  const wav = Buffer.from(encodeWav(Float32Array.of(-2, -0.5, 0, 0.5, 2)));
  assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), SAMPLE_RATE);
  assert.equal(wav.readUInt32LE(40), 10);
  assert.deepEqual(Array.from({ length: 5 }, (_, i) => wav.readInt16LE(44 + i * 2)), [-32768, -16384, 0, 16384, 32767]);
});

test('SI-SDR measures signal distortion independent of gain', () => {
  assert.equal(siSdr([4, 2], [1, 0]), siSdr([2, 1], [1, 0]));
  assert.equal(siSdr([1, 1], [1, 0]), 0);
  assert.equal(siSdr([0, 0], [1, 0]), -Infinity);
});

test('real model aligns speech, flushes a partial last frame, and starts each clip with fresh state', async () => {
  const denoise = await loadRnnoise(readFile);
  const speech = await readFixture(32);
  const { clean, noisy } = mixNoise(speech, 'Fan', 0, 3502);
  const end = noisy.length - 51;
  const input = noisy.subarray(0, end);
  const reference = clean.subarray(0, end);
  assert.notEqual(input.length % FRAME_SIZE, 0);
  const output = denoise(input);
  assert.equal(output.length, input.length);
  assert.ok(output.every(Number.isFinite));
  assert.ok(output.slice(-FRAME_SIZE).some(value => value !== 0));
  assert.ok(siSdr(output, reference) > siSdr(input, reference) + 1);
  assert.deepEqual(output, denoise(input));
});

test('steady noise reduction uses a profile at either end and preserves the clip length', async () => {
  const speech = await readFixture(32);
  const { clean, noisy } = mixNoise(speech, 'Fan', 0, 3502);
  const before = siSdr(noisy, clean);
  const denoise = await loadRnnoise(readFile);
  const rnnoiseScore = siSdr(denoise(noisy), clean);
  for (const start of [0, noisy.length - PRE_ROLL]) {
    const enhanced = reduceSteadyNoise(noisy, start);
    assert.equal(enhanced.length, noisy.length);
    assert.ok(enhanced.every(sample => Number.isFinite(sample) && Math.abs(sample) <= 1));
    const score = siSdr(enhanced, clean);
    assert.ok(score > before + 6);
    assert.ok(score > rnnoiseScore + 2);
  }
  assert.equal(siSdr(noisy, clean), before);
});

test('steady noise reduction rejects a truncated or silent profile', () => {
  const silent = new Float32Array(NOISE_PROFILE_LENGTH);
  assert.throws(() => reduceSteadyNoise(silent, 1), /within the clip/);
  assert.throws(() => reduceSteadyNoise(silent, 0), /nearly silent/);
});

test('strength blends aligned samples without accumulating edits or changing the source', () => {
  const original = Float32Array.of(1, 0, -1);
  const filtered = Float32Array.of(0.5, 0.5, 0);
  assert.deepEqual(mixEnhancement(original, filtered, 50), Float32Array.of(0.75, 0.25, -0.5));
  assert.deepEqual(mixEnhancement(original, filtered, 100), filtered);
  assert.deepEqual(mixEnhancement(original, filtered, 0), original);
  assert.deepEqual(original, Float32Array.of(1, 0, -1));
  assert.throws(() => mixEnhancement(original, filtered, 101), RangeError);
  assert.throws(() => mixEnhancement(original, filtered.slice(1), 50), RangeError);
});

// Project the output onto known clean speech in 100 ms blocks that are
// 15–30 dB below the loudest block. Residual fan noise alone shouldn't pass.
function quietSpeechGain(output, clean) {
  const block = SAMPLE_RATE / 10;
  const powers = [];
  for (let i = 0; i + block <= clean.length; i += block) {
    let power = 0;
    for (let j = i; j < i + block; j++) power += clean[j] ** 2;
    powers.push(power);
  }
  const peak = Math.max(...powers);
  let correlation = 0;
  let energy = 0;
  for (const [i, power] of powers.entries()) {
    if (power <= peak * 0.001 || power >= peak * 0.032) continue;
    energy += power;
    for (let j = i * block; j < (i + 1) * block; j++) correlation += output[j] * clean[j];
  }
  return 20 * Math.log10(correlation / energy);
}

test('Voice clarity preserves quieter speech and suppresses the demo fan', async () => {
  const { method, denoise } = await loadSpeech(readFile);
  assert.equal(method, 'DeepFilterNet3 + GTCRN');
  const { clean, noisy } = mixNoise(await readFixture(32), 'Fan', 0, 3502);
  const original = noisy.slice();
  const enhanced = mixEnhancement(noisy, denoise(noisy), DEFAULT_STRENGTH);
  assert.deepEqual(noisy, original);
  assert.equal(enhanced.length, noisy.length);
  assert.ok(enhanced.every(x => Number.isFinite(x) && Math.abs(x) <= 1));
  assert.ok(siSdr(enhanced, clean) - siSdr(noisy, clean) > 7.5);
  assert.ok(quietSpeechGain(enhanced, clean) > -3.5);
  const power = samples => samples.subarray(0, 15_000).reduce((sum, x) => sum + x * x, 0);
  assert.ok(power(enhanced) < 0.02 * power(noisy));
});

test('Voice clarity resets model state, preserves silence and flushes a partial final frame', async () => {
  const { denoise } = await loadSpeech(readFile);
  const speech = (await readFixture(96)).slice(17_007, 78_351);
  const enhanced = denoise(speech);
  assert.equal(enhanced.length, speech.length);
  assert.ok(enhanced.slice(-480).some(x => Math.abs(x) > 1e-6));
  assert.ok(siSdr(enhanced, speech) > 6);
  assert.deepEqual(denoise(new Float32Array(311)), new Float32Array(311));
  assert.deepEqual(denoise(speech), enhanced);
});

test('Voice clarity can use the small model alone when full-band assets are unavailable', async () => {
  const { method, denoise } = await loadSpeech(url => {
    if (url.pathname.includes('deepfilternet')) throw new Error('Offline');
    return readFile(url);
  });
  assert.equal(method, 'GTCRN');
  assert.deepEqual(denoise(new Float32Array(1)), new Float32Array(1));
  await assert.rejects(loadSpeech(() => { throw new Error('Offline'); }), /unavailable/);
});
