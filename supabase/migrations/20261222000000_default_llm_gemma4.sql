-- Default local LLM after the bake-off (ADR 0012, reports/model_selection.md):
-- gemma4:e4b replaces qwen3.5:9b, which failed the latency budget on the 8 GB GPU.
-- Only rows still on the previous default change; an administrator's own choice is kept.
alter table public.llm_config alter column local_model set default 'gemma4:e4b';
update public.llm_config set local_model = 'gemma4:e4b' where local_model = 'qwen3.5:9b';
