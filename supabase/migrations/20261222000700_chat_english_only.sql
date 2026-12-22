-- Answers are always in English (the corpus and the evaluation set are English),
-- so the per-session language mode, including the French mode, is removed.
alter table public.chat_sessions drop column if exists language_mode;
