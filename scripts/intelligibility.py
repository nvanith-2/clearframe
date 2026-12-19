"""Compute short-time objective intelligibility on the benchmark's exported WAVs."""

import subprocess
import tempfile
from pathlib import Path

import numpy as np
from pystoi import stoi
from scipy.io import wavfile


def read(path):
    rate, samples = wavfile.read(path)
    if rate != 48000 or samples.ndim != 1:
        raise ValueError(f"Expected mono 48 kHz audio in {path}")
    return samples.astype(np.float64) / 32768


def main():
    script = Path(__file__).with_name("benchmark.js")
    scores = {key: [] for key in ("noisy", "rnnoise", "steady", "clarity")}
    with tempfile.TemporaryDirectory() as folder:
        subprocess.run(["node", script, "--eval-wavs", folder], check=True)
        for path in sorted(Path(folder).glob("*-clean.wav")):
            clean = read(path)
            for method, values in scores.items():
                output = read(path.with_name(path.name.replace("clean.wav", method + ".wav")))
                values.append(stoi(clean, output, 48000, extended=False))
    for method, values in scores.items():
        print(f"{method:8s}  mean STOI {np.mean(values):.3f}  ({len(values)} mixtures)")


if __name__ == "__main__":
    main()
