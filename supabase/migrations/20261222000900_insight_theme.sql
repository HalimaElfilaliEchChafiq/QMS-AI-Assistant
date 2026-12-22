-- A short headline for each continuous-improvement insight. Rows drafted
-- before this migration have none; the page shows their finding instead.
alter table public.continuous_improvement_insights
  add column if not exists theme text check (theme is null or char_length(theme) <= 80);
