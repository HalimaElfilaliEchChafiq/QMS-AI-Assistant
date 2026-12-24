# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = [
#   "kokoro-onnx==0.6.1",
#   "soundfile==0.13.1",
#   "numpy>=2,<3",
#   "faster-whisper==1.2.1",
#   "onnx-asr[cpu,hub]==0.13.0",
#   "huggingface-hub>=0.30",
# ]
# ///
"""Speech-recognition bake-off for voice questions (CLAUDE.md A.2b, B.9).

There are no recordings of real shop-floor questions, so the test set is
synthetic and says so: gold-set questions spoken by Kokoro-82M in four voices
(two American, two British; female and male), mixed with generated machine
noise (broadband noise plus a 50 Hz hum and its harmonics) at a fixed
signal-to-noise ratio, with a fixed seed. Word error rate is computed after
normalising case, punctuation and dotted clause numbers.

Rule written before the run: lowest WER on the noisy set among candidates
whose real-time factor on the CPU is below 0.5 (a 5-second question is
transcribed in under 2.5 s without a GPU, the default Docker profile).

    uv run scripts/bench/speech_bakeoff.py --out reports/speech/bakeoff.json

Candidates run on the CPU only: the default stack has no GPU, and the GPU is
reserved for the language model.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import re
import sys
import time
import wave
from pathlib import Path

import numpy as np
import onnx_asr
import soundfile as sf
from faster_whisper import WhisperModel
from huggingface_hub import snapshot_download
from kokoro_onnx import Kokoro

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from provenance import provenance

ROOT = Path(__file__).resolve().parents[2]
GOLD = ROOT / "packages" / "eval" / "gold" / "questions.json"
SEED = 20261224
QUESTIONS = 40
VOICES = ("af_heart", "am_michael", "bf_emma", "bm_george")
SNR_DB = 10.0
RATE = 16_000
MAX_RTF = 0.5


def normalise(text: str) -> list[str]:
    """Lower-case words without punctuation; "8.5.1.1" and "8 point 5" both become digit tokens."""
    text = text.lower().replace("%", " percent")
    text = re.sub(r"(\d)\.(?=\d)", r"\1 ", text)
    text = re.sub(r"\bpoint\b", " ", text)
    text = re.sub(r"[^a-z0-9' ]+", " ", text)
    return text.split()


def word_errors(reference: list[str], hypothesis: list[str]) -> int:
    """Levenshtein distance over words."""
    previous = list(range(len(hypothesis) + 1))
    for i, ref in enumerate(reference, 1):
        current = [i]
        for j, hyp in enumerate(hypothesis, 1):
            current.append(min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (ref != hyp)))
        previous = current
    return previous[-1]


def machine_noise(samples: int, rng: np.random.Generator) -> np.ndarray:
    """Broadband noise with a low-frequency tilt plus mains hum and harmonics."""
    white = rng.standard_normal(samples)
    tilted = np.convolve(white, np.ones(8) / 8, mode="same")
    t = np.arange(samples) / RATE
    hum = sum(np.sin(2 * np.pi * 50 * k * t + rng.uniform(0, np.pi)) / k for k in (1, 2, 3, 5))
    noise = tilted + 0.3 * hum
    return noise / np.sqrt(np.mean(noise**2))


def resample(audio: np.ndarray, source_rate: int) -> np.ndarray:
    """Linear-interpolation resampling to 16 kHz (speech band only)."""
    duration = len(audio) / source_rate
    target = np.linspace(0, duration, int(duration * RATE), endpoint=False)
    return np.interp(target, np.arange(len(audio)) / source_rate, audio)


def write_pcm16(path: Path, audio: np.ndarray) -> None:
    """16-bit PCM mono WAV (the format every candidate reads)."""
    pcm = np.clip(audio, -1, 1)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(RATE)
        handle.writeframes((pcm * 32767).astype("<i2").tobytes())


def build_set(work: Path, kokoro_dir: Path) -> list[dict]:
    """Synthesise the clean and noisy versions of each question."""
    gold = json.loads(GOLD.read_text(encoding="utf-8"))["questions"]
    stride = max(1, len(gold) // QUESTIONS)
    picked = gold[::stride][:QUESTIONS]
    kokoro = Kokoro(str(kokoro_dir / "kokoro-v1.0.onnx"), str(kokoro_dir / "voices-v1.0.bin"))
    rng = np.random.default_rng(SEED)
    items = []
    for i, q in enumerate(picked):
        voice = VOICES[i % len(VOICES)]
        lang = "en-gb" if voice.startswith("b") else "en-us"
        samples, rate = kokoro.create(q["question"], voice=voice, speed=1.0, lang=lang)
        clean = resample(np.asarray(samples, dtype=np.float64), rate)
        clean = clean / np.max(np.abs(clean)) * 0.7
        noise = machine_noise(len(clean), rng)
        signal_rms = np.sqrt(np.mean(clean**2))
        noisy = clean + noise * signal_rms / (10 ** (SNR_DB / 20))
        noisy = noisy / max(1.0, np.max(np.abs(noisy)))
        for kind, audio in (("clean", clean), ("noisy", noisy)):
            write_pcm16(work / f"{q['id']}-{kind}.wav", audio)
        items.append({"id": q["id"], "voice": voice, "text": q["question"], "seconds": len(clean) / RATE})
    return items


#: Model repositories and the commits measured (B.9.2: pinned revisions).
WHISPER_TURBO = ("mobiuslabsgmbh/faster-whisper-large-v3-turbo", "0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf")
WHISPER_SMALL = ("Systran/faster-whisper-small", "536b0662742c02347bc0e980a01041f333bce120")
PARAKEET = ("istupakov/parakeet-tdt-0.6b-v3-onnx", "14bad591109f9512ad41f964d38c55b3c5d4a67e")


def whisper(repo: str, revision: str):
    """A faster-whisper transcriber on the CPU (int8), from a pinned revision."""
    model = WhisperModel(snapshot_download(repo, revision=revision), device="cpu", compute_type="int8")

    def transcribe(path: Path) -> str:
        # Decoded here, not by faster-whisper: its file path goes through PyAV, and
        # faster-whisper 1.2.1 passes an argument PyAV 19 no longer accepts.
        audio, rate = sf.read(str(path), dtype="float32")
        if rate != RATE:
            raise ValueError(f"{path} is {rate} Hz; faster-whisper expects {RATE} Hz")
        segments, _ = model.transcribe(audio, beam_size=5, language="en", vad_filter=False)
        return " ".join(s.text.strip() for s in segments)

    return transcribe


def parakeet():
    """Parakeet TDT 0.6B v3 (ONNX export) on the CPU."""
    model = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v3", repo_id=PARAKEET[0], revision=PARAKEET[1])
    return lambda path: model.recognize(str(path))


CANDIDATES = {
    "faster-whisper large-v3-turbo (int8)": (lambda: whisper(*WHISPER_TURBO), WHISPER_TURBO, "MIT"),
    "faster-whisper small (int8, current default)": (lambda: whisper(*WHISPER_SMALL), WHISPER_SMALL, "MIT"),
    "Parakeet TDT 0.6B v3 (ONNX)": (parakeet, PARAKEET, "CC-BY-4.0"),
}


def bootstrap(errors: list[int], words: list[int], rng: np.random.Generator) -> tuple[float, float]:
    """95 % bootstrap interval of corpus WER over questions."""
    e, w = np.array(errors), np.array(words)
    draws = rng.integers(0, len(e), size=(2000, len(e)))
    wer = e[draws].sum(axis=1) / w[draws].sum(axis=1)
    return float(np.percentile(wer, 2.5)), float(np.percentile(wer, 97.5))


def main() -> int:
    """Build the set, run every candidate on it, write the report."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "--work",
        type=Path,
        default=Path(os.environ.get("LOCALAPPDATA", Path.home() / ".cache")) / "qualitypilot" / "speech",
    )
    parser.add_argument("--kokoro", type=Path, required=True, help="folder with kokoro-v1.0.onnx and voices-v1.0.bin")
    args = parser.parse_args()
    args.work.mkdir(parents=True, exist_ok=True)
    items = build_set(args.work, args.kokoro)
    audio_seconds = sum(i["seconds"] for i in items)
    rng = np.random.default_rng(SEED)
    results = {}
    for name, (factory, repo, licence) in CANDIDATES.items():
        sys.stdout.write(f"== {name}\n")
        started = time.perf_counter()
        transcribe = factory()
        load_s = time.perf_counter() - started
        transcribe(args.work / f"{items[0]['id']}-clean.wav")  # warm-up
        entry: dict = {"repo": repo[0], "revision": repo[1], "licence": licence, "loadSeconds": round(load_s, 1)}
        for kind in ("clean", "noisy"):
            errors, words, seconds, samples = [], [], 0.0, []
            for item in items:
                t0 = time.perf_counter()
                text = transcribe(args.work / f"{item['id']}-{kind}.wav")
                seconds += time.perf_counter() - t0
                ref, hyp = normalise(item["text"]), normalise(text)
                errors.append(word_errors(ref, hyp))
                words.append(len(ref))
                if len(samples) < 3 and errors[-1]:
                    samples.append({"id": item["id"], "reference": item["text"], "hypothesis": text})
            low, high = bootstrap(errors, words, rng)
            entry[kind] = {
                "wer": round(sum(errors) / sum(words), 4),
                "werCi95": [round(low, 4), round(high, 4)],
                "rtf": round(seconds / audio_seconds, 3),
                "errorExamples": samples,
            }
        results[name] = entry
        sys.stdout.write(json.dumps({k: entry[k] for k in ("clean", "noisy")}, default=str)[:400] + "\n")
    eligible = {n: r for n, r in results.items() if r["noisy"]["rtf"] < MAX_RTF}
    winner = min(eligible, key=lambda n: eligible[n]["noisy"]["wer"]) if eligible else None
    report = {
        "context": provenance(),
        "host": {"processor": platform.processor(), "device": "cpu"},
        "set": {
            "questions": len(items),
            "audioSeconds": round(audio_seconds, 1),
            "voices": list(VOICES),
            "snrDb": SNR_DB,
            "seed": SEED,
            "source": "synthetic: Kokoro-82M speech of gold-set questions plus generated machine noise",
        },
        "rule": f"lowest noisy WER among candidates with CPU real-time factor below {MAX_RTF}",
        "winner": winner,
        "candidates": results,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")
    sys.stdout.write(f"Winner: {winner}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
