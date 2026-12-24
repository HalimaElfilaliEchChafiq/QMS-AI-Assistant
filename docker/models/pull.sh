#!/bin/sh
# Pulls the local models QualityPilot uses and derives the text-only chat
# model, as scripts/setup-ollama-models.mjs does on a developer machine:
# gemma4:e4b without its vision and audio projector (the second FROM line).
# PULL_LLM=false skips the 6.6 GB chat model (the CI smoke test needs only
# the embedder); chat answers then report that the model is missing.
set -eu
ollama pull bge-m3
if [ "${PULL_LLM:-true}" = "false" ]; then
  echo "Models ready (embedder only, PULL_LLM=false)."
  exit 0
fi
ollama pull gemma4:e4b
if ! ollama show qualitypilot/gemma4-e4b-text > /dev/null 2>&1; then
  ollama show --modelfile gemma4:e4b | awk '/^FROM / { if (seen++) next } { print }' > /tmp/Modelfile
  ollama create qualitypilot/gemma4-e4b-text -f /tmp/Modelfile
fi
echo "Models ready."
