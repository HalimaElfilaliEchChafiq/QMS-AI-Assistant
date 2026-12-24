# 0017. Speech recognition: Parakeet TDT 0.6B v3 recommended, server kept outside the stack

Date: 2026-12-24. Status: accepted.

## Context
Voice questions are sent by `apps/web/app/api/chat/transcribe/route.ts` to an OpenAI-compatible transcription endpoint: a cloud provider, or a local server at `WHISPER_LOCAL_URL` whose model defaults to `Systran/faster-whisper-small`. CLAUDE.md A.2b asks for the model with the lowest word error rate on shop-floor style questions among Whisper large-v3-turbo and Parakeet TDT 0.6B v3. No real recordings exist, so the bake-off (`reports/model_selection.md`, Speech recognition) uses synthetic speech with machine noise, on the CPU.

## Options considered
1. Whisper large-v3-turbo: noisy WER 0.030, but a real-time factor of 1.68 on the CPU, over the 0.5 limit set before the run.
2. faster-whisper small (the current default): noisy WER 0.044, real-time factor 0.40.
3. Parakeet TDT 0.6B v3 (ONNX export, CC-BY-4.0): noisy WER 0.028, real-time factor 0.19.
4. Ship a transcription service with Parakeet in the Docker stack.

## Decision
Parakeet TDT 0.6B v3 is the recommended model for the local transcription server, and the bake-off result is recorded in `docs/MODELS.md` with its pinned revision. The application keeps calling a server through the OpenAI transcription API and does not ship one; the default model name stays `Systran/faster-whisper-small`, which more OpenAI-compatible servers can load.

## Consequences
- Voice input is optional, as before: the demo and the Docker stack do not depend on it.
- The WER difference between Parakeet and Whisper small is inside the bootstrap intervals; the measured gain is speed (half the CPU time), not a proven accuracy gain.
- Parakeet's licence requires attribution to NVIDIA when its weights are redistributed; the project does not redistribute them.
- The test set is synthetic, so the WERs are a lower bound for real shop-floor audio.
