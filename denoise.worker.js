import { loadRnnoise } from './rnnoise.js';
import { reduceSteadyNoise } from './steady-noise.js';
import { loadSpeech } from './speech.js';

async function processor(mode, profileStart) {
  if (mode === 'steady') {
    return { method: 'Spectral filtering', denoise: input => reduceSteadyNoise(input, profileStart) };
  }
  if (mode === 'voice') {
    try {
      return await loadSpeech();
    } catch {
      // Keep the smaller legacy model available on browsers without Wasm SIMD.
      return { method: 'RNNoise', denoise: await loadRnnoise(), fallback: true };
    }
  }
  return { method: 'RNNoise', denoise: await loadRnnoise() };
}

self.addEventListener('message', async ({ data }) => {
  try {
    const { buffer, mode, profileStart } = data;
    const { method, denoise, fallback } = await processor(mode, profileStart);
    const started = performance.now();
    const samples = denoise(new Float32Array(buffer));
    self.postMessage({ samples, method, fallback, elapsed: performance.now() - started }, [samples.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
});
