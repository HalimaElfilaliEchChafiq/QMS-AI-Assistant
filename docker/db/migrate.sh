#!/bin/sh
# Applies supabase/migrations/*.sql in file-name order, once each, and records
# them in supabase_migrations.schema_migrations (the table the Supabase CLI
# uses). Runs after Auth and Storage have created their schemas, because the
# migrations reference auth.users and storage.buckets.
set -eu
export PGHOST="${PGHOST:-db}" PGUSER="${PGUSER:-postgres}" PGDATABASE="${PGDATABASE:-postgres}"
psql -v ON_ERROR_STOP=1 -q <<'SQL'
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text primary key,
  name text,
  statements text[]
);
SQL
load_vector="do \$\$ declare t text; begin
  select format('%I.%I', n.nspname, ty.typname) into t from pg_type ty join pg_namespace n on n.oid = ty.typnamespace where ty.typname = 'vector';
  if t is not null then execute format('select %L::%s', '[1]', t); end if;
end \$\$;"
applied=0
for file in /migrations/*.sql; do
  name=$(basename "$file" .sql)
  version=${name%%_*}
  done_already=$(psql -tAq -c "select 1 from supabase_migrations.schema_migrations where version = '$version'")
  [ "$done_already" = "1" ] && continue
  echo "Applying $name"
  # Loading pgvector's library first turns hnsw.* into real settings, which a
  # non-superuser may set on a function (migration 20261221000300 does).
  psql -v ON_ERROR_STOP=1 -q -1 -c "$load_vector" -f "$file"
  psql -v ON_ERROR_STOP=1 -q -c "insert into supabase_migrations.schema_migrations (version, name) values ('$version', '${name#*_}')"
  applied=$((applied + 1))
done
# The stored local LLM URL takes precedence over the environment, and its
# default (127.0.0.1) is the web container itself inside this stack. Point the
# default at the Ollama service on every start. Any other URL an admin set is
# kept; 127.0.0.1 cannot reach Ollama from inside the web container anyway.
if [ -n "${STACK_OLLAMA_URL:-}" ]; then
  psql -v ON_ERROR_STOP=1 -q -v url="$STACK_OLLAMA_URL" <<'SQL'
update public.llm_config set local_url = :'url'
 where id = 1 and local_url = 'http://127.0.0.1:11434';
SQL
fi
# PostgREST caches the schema; ask it to reload after a change.
[ "$applied" -gt 0 ] && psql -q -c "notify pgrst, 'reload schema'"
echo "Migrations up to date ($applied applied)."
