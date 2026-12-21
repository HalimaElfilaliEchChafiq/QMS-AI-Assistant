-- Structured PFMEA rows.
-- Rows are validated in the application (Zod) and their Action Priority is
-- computed deterministically from the configured AP table; the identifier of
-- that table is stored so a report can always be traced to the logic used.
alter table public.pfmea_reports
    add column if not exists rows jsonb not null default '[]'::jsonb,
    add column if not exists invalid_rows jsonb not null default '[]'::jsonb,
    add column if not exists ap_table_id text;

comment on column public.pfmea_reports.rows is 'Validated PFMEA rows; actionPriority computed by @kit/quality, never by the LLM';
comment on column public.pfmea_reports.invalid_rows is 'Rows the model produced that failed validation even after repair, kept for review';
comment on column public.pfmea_reports.ap_table_id is 'Identifier of the Action Priority table used to compute actionPriority';
