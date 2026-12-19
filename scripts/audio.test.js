import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { encodeWav, FRAME_SIZE, mixNoise, NOISE_PROFILE_LENGTH, PRE_ROLL, SAMPLE_RATE, siSdr } from '../audio.js';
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
