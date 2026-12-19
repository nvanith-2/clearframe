import { readFile } from 'node:fs/promises';
import { SAMPLE_RATE } from '../audio.js';

export async function readFixture(id) {
  // The bundled fixtures use the canonical 44-byte PCM WAV header.
  const wav = await readFile(new URL(`../samples/speech-${id}.wav`, import.meta.url));
  const dataLength = wav.readUInt32LE(40);
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 16) !== 'WAVEfmt '
    || wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== SAMPLE_RATE
    || wav.readUInt16LE(34) !== 16 || wav.toString('ascii', 36, 40) !== 'data'
    || dataLength !== wav.length - 44 || dataLength % 2 !== 0) {
    throw new Error(`Unexpected WAV format for sample ${id}`);
  }
  const audio = new Float32Array(dataLength / 2);
  for (let i = 0; i < audio.length; i++) audio[i] = wav.readInt16LE(44 + i * 2) / 32_768;
  return audio;
}
