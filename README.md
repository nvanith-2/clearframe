# Clearframe

Clearframe reduces background noise in speech recordings. Its default **Voice clarity** mode combines two pretrained speech models, DeepFilterNet3 and GTCRN. All processing happens locally in a Web Worker. Compare synchronized playback, adjust the strength and download a 48 kHz mono WAV. [Live demo](https://nvanith-2.github.io/clearframe/)

## Run the demo

Click anywhere in the **Choose audio** area or drop a recording there. Opening `index.html` directly gives you a link to the hosted app. To run the local code, start a server from this directory and open [the local demo](http://127.0.0.1:8765/).

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

Select **Load the sample clip** to try a ten-second recording that mixes public speech with generated fan noise. Press **Play** and switch between **Original** and **Enhanced** during a quiet passage. **Voice clarity** starts at 95% strength. If speech sounds faint, try 80% to mix in more of the original. The preview and **Download WAV** both update when you release the slider. Start with the original recording each time. Filtering a previous export again can erase quiet words.

**General noise** uses the smaller RNNoise model. For a consistent fan or hum, select **Steady noise**, move the playback slider to the start of a 0.35-second stretch containing background noise alone, and select **Use noise at playhead**. Speech in the profile can be attenuated along with the noise. Clips can be up to 90 seconds and 30 MB. WAV, MP3, M4A, and FLAC decoding depend on the browser.

The demo needs a static HTTP server and a modern browser. The JavaScript, model, and sample files are bundled together, so the app uses no API key or remote inference service. To add a live link to a portfolio, serve this directory on a static host that supports JavaScript modules and keep the relative paths intact.

## How inference works

1. **Decode and resample.** Web Audio decodes the file and resamples it to 48 kHz. Multichannel input is averaged to mono.
2. **Run two independent estimates.** Both models receive the original recording. DeepFilterNet3 processes full-band audio in 480-sample hops. GTCRN's adapter takes 768 samples at 48 kHz and runs the network at 16 kHz. The app downloads about 18 MB of model and runtime assets on first use. If one fails to load, the app can use the other. If neither loads, it tries RNNoise. The Method field shows what ran.
3. **Align and blend.** The worker flushes the tails and compensates for 1,440 samples of delay in DeepFilterNet3 and 890 samples in GTCRN. The mix uses 60% DeepFilterNet3 and 40% GTCRN. The worker estimates level loss in stronger speech blocks and applies a bounded, smoothed gain to help quieter syllables. Peak limiting keeps headroom.
4. **Preview and export.** The strength slider blends the result with the aligned original without running inference again. Both waveforms use the same scale and playback position. The browser encodes the selected blend as 16-bit PCM WAV. The displayed processing time covers the denoising function, including per-clip state creation, and excludes asset loading, decoding, the slider mix and export.

The two other modes run independently. [RNNoise](https://arxiv.org/abs/1709.08243) predicts suppression gains across frequency bands in 480-sample frames. Steady noise estimates background power per frequency bin from a selected interval, filters overlapping FFT windows and attenuates gaps.

The model is designed for speech. Music, overlapping voices, reverb, and very quiet speech can produce artifacts. Mono downmixing can also attenuate sounds recorded out of phase between channels.

## Benchmark

Use Node.js 20 or newer to run the tests and benchmark without installing packages.

```bash
node --test
node scripts/benchmark.js
node scripts/benchmark.js --json
```

The benchmark mixes three LibriSpeech `test-clean` recordings from different speakers with three generated noise profiles at −5, 0, and +5 dB input SNR. Mixtures use seeded noise and include 400 ms of noise before and after the speech excerpt. It compares the raw mixture, an RMS noise gate and all three modes with their default strengths. The gate and Steady noise use the noise-only opening for calibration. [SI-SDR](https://arxiv.org/abs/1811.02508) compares each output with the time-aligned clean reference. Positive changes indicate less distortion relative to the noisy input.

| Mean SI-SDR change | Cases | Gate | RNNoise | Steady noise | Voice clarity |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fan | 9 | +2.95 dB | +4.35 dB | +7.63 dB | +8.42 dB |
| Typing | 9 | −3.12 dB | +7.34 dB | +1.04 dB | +10.40 dB |
| Traffic | 9 | +1.10 dB | +5.64 dB | +6.84 dB | +9.81 dB |
| Overall | 27 | +0.31 dB | +5.77 dB | +5.17 dB | **+9.54 dB** |

On the built-in fan sample, Steady noise had a slightly higher SI-SDR gain (+8.38 vs +8.21 dB). Voice clarity retained more quiet speech. In 100 ms blocks 15–30 dB below the loudest clean block, projecting the output onto the reference gave about −2.2 dB of speech attenuation for Voice clarity and −5.2 dB for Steady noise. This check complements SI-SDR, which ignores overall gain.

For a separate intelligibility check, the optional Python script evaluates the 16-bit WAV exports against the clean reference using [pystoi](https://github.com/mpariente/pystoi). Mean STOI was 0.750 for noisy input, 0.811 for RNNoise, 0.714 for Steady noise and 0.853 for Voice clarity. Higher is better. STOI estimates intelligibility and does not measure the percentage of words understood.

```bash
python3 -m pip install pystoi==0.4.1
python3 scripts/intelligibility.py
```

These are development results on a small set of simulated mixtures used for tuning. Recordings from unseen environments and human listening tests are still needed to evaluate real-world quality.

## Portfolio copy

**Project description**

Clearframe runs two pretrained speech enhancement models locally in the browser using WebAssembly. I aligned and blended their outputs, added adjustable noise reduction and built synchronized playback for comparing quiet passages. I evaluated the pipeline on 27 synthetic mixtures and measured a mean SI-SDR gain of 9.54 dB over the noisy input.

**Resume bullet**

> Built a browser-based speech enhancement pipeline with DeepFilterNet3, GTCRN and WebAssembly. Achieved a mean SI-SDR gain of 9.54 dB over noisy input on 27 synthetic mixtures, compared with 5.77 dB for RNNoise.

**Interview demo**

Play the fan sample and switch versions during a quiet phrase. Explain how model delay affects blending, why two passes over the same audio can weaken speech, and how the quiet-speech check complements SI-SDR.

## Credits

The [DeepFilterNet3 model](https://github.com/Rikorose/DeepFilterNet/tree/main/models) is the original ONNX archive stored with a `.bin` extension. Its SHA-256 is `c94d91f70911001c946e0fabb4aa9adc37045f45a03b56008cb0c8244cb63616`. The [Mezon bindings](https://github.com/mezonai/mezon-noise-suppression/blob/b36d52bbd5a6d9a466fb7743263d4940f4ca9370/src/df3/df.js) use a fresh synchronous Wasm instance for each clip. The [compatible v2 Wasm binary](https://github.com/boredland/noise/blob/711c6db41c20f47e49ee6d699d32af8822b0637a/public/model/v2/pkg/df_bg.wasm) and MIT notices are bundled locally.

[GTCRN](https://github.com/Xiaobin-Rong/gtcrn) uses [@sapphi-red/gtcrn-wasm](https://github.com/sapphi-red/gtcrn-wasm) version 0.0.3. The wrapper, model and pffft notices are in `vendor/gtcrn/`.

The app uses Jitsi's RNNoise v0.1 WebAssembly build pinned to `cb529a59a8478fe604e57986fc96afdaecfa6fb7`. Jitsi's Apache 2.0 and Xiph.Org's BSD-3-Clause notices are included in `vendor/rnnoise/`. [Pinned Jitsi source](https://github.com/jitsi/rnnoise-wasm/tree/cb529a59a8478fe604e57986fc96afdaecfa6fb7) · [Xiph.Org RNNoise](https://github.com/xiph/rnnoise/tree/v0.1)

The speech fixtures come from the LibriSpeech ASR corpus by Vassil Panayotov, Guoguo Chen, Daniel Povey, and Sanjeev Khudanpur, distributed under CC BY 4.0. The source FLACs were converted to 48 kHz mono PCM WAV. The demo adds synthetic fan noise at runtime. [LibriSpeech at OpenSLR](https://www.openslr.org/12) · [Clean test split](https://huggingface.co/datasets/openslr/librispeech_asr/viewer/clean/test) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

| Fixture | LibriSpeech utterance |
| --- | --- |
| `speech-32.wav` | `6930-76324-0011` |
| `speech-96.wav` | `1320-122617-0018` |
| `speech-160.wav` | `5639-40744-0023` |
