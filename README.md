# Clearframe

Clearframe removes background noise from speech recordings using pretrained RNNoise. Pick an audio clip, compare synchronized waveforms and playback, and export a 48 kHz mono WAV. The browser runs inference locally in a Web Worker and keeps recordings on the device.

## Run the demo

From this directory, run the following command and open [the local demo](http://127.0.0.1:8765/).

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

The included ten-second sample mixes a public speech recording with generated fan noise. Press **Play**, switch between **Original** and **Enhanced** at the same point, and select **Download WAV**. You can also choose or drop your own clip. The app supports clips up to 90 seconds and 30 MB. WAV, MP3, M4A, and FLAC decoding depend on the browser.

The demo needs a static HTTP server and a modern browser. The JavaScript, model, and sample files are bundled together, so the app uses no API key or remote inference service. To add a live link to a portfolio, serve this directory on a static host that supports JavaScript modules and keep the relative paths intact.

## How inference works

1. **Decode and resample.** Web Audio decodes the file and resamples it to 48 kHz. Multichannel input is averaged to mono.
2. **Run the model.** The worker scales samples from Web Audio's normalized float range to RNNoise's PCM amplitude range and feeds 480 samples every frame. RNNoise v0.1 combines DSP with a recurrent neural network that predicts suppression gains across frequency bands. Its state persists across one clip and resets between clips. [RNNoise paper](https://arxiv.org/abs/1709.08243)
3. **Align both tracks.** The wrapper skips the first output frame, supplies a final zero frame to flush overlap-add synthesis, and trims the padded output to the original sample count. Both waveforms use the same amplitude scale, and both playback versions use the same clock position.
4. **Export.** The browser encodes the enhanced signal as 16-bit PCM WAV. The processing time shown in the app measures inference after model initialization.

The model is designed for speech. Music, overlapping voices, reverb, and very quiet speech can produce artifacts. Mono downmixing can also attenuate sounds recorded out of phase between channels.

## Benchmark

Use Node.js 20 or newer to run the tests and benchmark without installing packages.

```bash
node --test
node scripts/benchmark.js
node scripts/benchmark.js --json
```

The benchmark mixes three LibriSpeech `test-clean` recordings from different speakers with three generated noise profiles at −5, 0, and +5 dB input SNR. Mixtures use seeded noise and include 400 ms of noise before and after the speech excerpt. The comparison uses the raw mixture, an RMS noise gate calibrated on the opening noise-only interval, and the same RNNoise inference code as the browser. SI-SDR compares the output with the time-aligned clean reference. Positive changes indicate less distortion relative to the noisy input. [SI-SDR paper](https://arxiv.org/abs/1811.02508)

| Generated background | Cases | Gate mean SI-SDR change | RNNoise mean SI-SDR change |
| --- | ---: | ---: | ---: |
| Fan | 9 | +2.95 dB | +4.35 dB |
| Typing | 9 | −3.12 dB | +7.34 dB |
| Traffic | 9 | +1.10 dB | +5.64 dB |
| Overall | 27 | +0.31 dB | +5.77 dB |

The smallest RNNoise improvement was +0.02 dB on the +5 dB traffic mixture of clip `6930-76324-0011`. The average real-time factor was 0.007 on an Apple M5 with Node.js 24.22.3, or roughly 70 ms of inference for ten seconds of audio. Timing excludes decoding, model initialization, and export. This small synthetic benchmark measures signal reconstruction. Real recordings and listener ratings would test how well the results generalize to perceived quality and intelligibility.

## Portfolio copy

**Project description**

Clearframe is a browser-based speech enhancement app that runs pretrained RNNoise locally with WebAssembly. It lets users compare the same moment before and after denoising and download the enhanced recording. I evaluated the model against an RMS noise gate on 27 synthetic speech mixtures and measured a mean improvement of 5.77 dB SI-SDR over the noisy input.

**Resume bullet**

> Built a browser-based speech enhancement pipeline using pretrained RNNoise and WebAssembly, with synchronized A/B playback and WAV export. Benchmarked 27 controlled noise mixtures and measured a mean +5.77 dB SI-SDR improvement over noisy input versus +0.31 dB for an RMS noise gate.

**Interview demo**

Play the fan-noise sample and switch versions during speech. Explain why the 10 ms frames share recurrent state, why the implementation flushes the final frame, and how alignment affects SI-SDR. Walk through the traffic case with almost no improvement and describe how you would use real recordings and listener ratings to evaluate it further.

## Credits

The app uses Jitsi's RNNoise v0.1 WebAssembly build pinned to `cb529a59a8478fe604e57986fc96afdaecfa6fb7`. Jitsi's Apache 2.0 and Xiph.Org's BSD-3-Clause notices are included in `vendor/rnnoise/`. [Pinned Jitsi source](https://github.com/jitsi/rnnoise-wasm/tree/cb529a59a8478fe604e57986fc96afdaecfa6fb7) · [Xiph.Org RNNoise](https://github.com/xiph/rnnoise/tree/v0.1)

The speech fixtures come from the LibriSpeech ASR corpus by Vassil Panayotov, Guoguo Chen, Daniel Povey, and Sanjeev Khudanpur, distributed under CC BY 4.0. The source FLACs were converted to 48 kHz mono PCM WAV. The demo adds synthetic fan noise at runtime. [LibriSpeech at OpenSLR](https://www.openslr.org/12) · [Clean test split](https://huggingface.co/datasets/openslr/librispeech_asr/viewer/clean/test) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

| Fixture | LibriSpeech utterance |
| --- | --- |
| `speech-32.wav` | `6930-76324-0011` |
| `speech-96.wav` | `1320-122617-0018` |
| `speech-160.wav` | `5639-40744-0023` |
