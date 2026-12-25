"""Narration for the demo video with Kokoro-82M (Apache-2.0) through kokoro-onnx (MIT).

Reads a JSON list of scenes ({"scene": name, "sentences": [...], "voice"?: id}) and writes,
for each sentence, a 24 kHz mono WAV and its duration, so the video script can
time captions to the voice exactly:

    uv run --no-project --python 3.12 --with kokoro-onnx==0.6.1 --with soundfile \
        python -I scripts/demo/tts.py <scenes.json> <out dir> <model dir>

The model files (kokoro-v1.0.onnx, voices-v1.0.bin) come from the kokoro-onnx
release model-files-v1.1; scripts/record_demo.py downloads them and checks
their SHA-256.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import soundfile as sf
from kokoro_onnx import Kokoro

VOICE = "af_heart"
SPEED = 1.1
LANG = "en-us"


def main() -> int:
    """Synthesise every sentence and write durations.json next to the WAV files."""
    scenes_path, out_dir, model_dir = (Path(a) for a in sys.argv[1:4])
    out_dir.mkdir(parents=True, exist_ok=True)
    kokoro = Kokoro(str(model_dir / "kokoro-v1.0.onnx"), str(model_dir / "voices-v1.0.bin"))
    durations: dict[str, list[float]] = {}
    for scene in json.loads(scenes_path.read_text(encoding="utf-8")):
        name = scene["scene"]
        voice = scene.get("voice", VOICE)
        durations[name] = []
        for i, sentence in enumerate(scene["sentences"]):
            samples, rate = kokoro.create(sentence, voice=voice, speed=SPEED, lang=LANG)
            sf.write(out_dir / f"{name}-{i:02d}.wav", samples, rate)
            durations[name].append(round(len(samples) / rate, 3))
    (out_dir / "durations.json").write_text(json.dumps(durations, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
