-- Default local LLM: the text-only derivative of gemma4:e4b (same weights, no
-- vision/audio projector), created by `pnpm models:setup`. The app sends only
-- text to the local model, and dropping the 946 MiB projector keeps the GPU
-- headroom the demo recording needs (reports/vram/, ADR 0014).
-- Only rows still on the previous default change; an administrator's own choice is kept.
alter table public.llm_config alter column local_model set default 'qualitypilot/gemma4-e4b-text';
update public.llm_config set local_model = 'qualitypilot/gemma4-e4b-text' where local_model = 'gemma4:e4b';
