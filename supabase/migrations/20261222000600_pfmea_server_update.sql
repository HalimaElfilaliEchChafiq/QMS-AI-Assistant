-- PFMEA rows are edited in the grid and saved by the server (PUT /api/qms/pfmea/:id),
-- which revalidates the rows and recomputes Action Priority before writing.
-- Only the service role may update; authenticated users keep no UPDATE grant,
-- so a stored Action Priority is always one the server computed.
grant update (rows, invalid_rows, generated_content, ap_table_id) on public.pfmea_reports to service_role;
