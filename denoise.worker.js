import { loadRnnoise } from './rnnoise.js';

self.addEventListener('message', async ({ data }) => {
  try {
    const denoise = await loadRnnoise();
    const started = performance.now();
    const samples = denoise(new Float32Array(data));
    self.postMessage({ samples, elapsed: performance.now() - started }, [samples.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
});
