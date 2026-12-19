import createModule from './vendor/rnnoise/rnnoise.js';
import { FRAME_SIZE } from './audio.js';

const wasmUrl = new URL('./vendor/rnnoise/rnnoise.wasm', import.meta.url);

export async function loadRnnoise(readWasm) {
  const binary = readWasm ? await readWasm(wasmUrl) : await fetchWasm();
  const model = await createModule({ wasmBinary: binary });
  return (samples) => denoise(model, samples);
}

async function fetchWasm() {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error('Could not load the RNNoise model.');
  return response.arrayBuffer();
}

function denoise(model, samples) {
  const output = new Float32Array(samples.length);
  const frameCount = Math.ceil(samples.length / FRAME_SIZE);
  const state = model._rnnoise_create(0);
  const frame = model._malloc(FRAME_SIZE * Float32Array.BYTES_PER_ELEMENT);
  try {
    if (!state || !frame) throw new Error('Could not allocate RNNoise working memory.');
    const frameStart = frame / Float32Array.BYTES_PER_ELEMENT;
    const heapFrame = model.HEAPF32.subarray(frameStart, frameStart + FRAME_SIZE);

    // RNNoise v0.1 overlap-add emits the previous frame. Flush once and skip its first output.
    for (let index = 0; index <= frameCount; index++) {
      const offset = index * FRAME_SIZE;
      const length = Math.min(FRAME_SIZE, samples.length - offset);
      heapFrame.fill(0);
      for (let i = 0; i < length; i++) heapFrame[i] = samples[offset + i] * 32_768;
      model._rnnoise_process_frame(state, frame, frame);
      if (index === 0) continue;

      const outputOffset = offset - FRAME_SIZE;
      const outputLength = Math.min(FRAME_SIZE, samples.length - outputOffset);
      for (let i = 0; i < outputLength; i++) {
        output[outputOffset + i] = Math.max(-1, Math.min(1, heapFrame[i] / 32_768));
      }
    }
  } finally {
    if (frame) model._free(frame);
    if (state) model._rnnoise_destroy(state);
  }
  return output;
}
