import { loadRnnoise } from './rnnoise.js';
import { reduceSteadyNoise } from './steady-noise.js';

self.addEventListener('message', async ({ data }) => {
  try {
    const { buffer, mode, profileStart } = data;
    const denoise = mode === 'steady'
      ? input => reduceSteadyNoise(input, profileStart)
      : await loadRnnoise();
    const started = performance.now();
    const samples = denoise(new Float32Array(buffer));
    self.postMessage({ samples, elapsed: performance.now() - started }, [samples.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
});
