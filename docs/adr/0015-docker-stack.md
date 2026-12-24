# 0015. One-command Docker stack: self-hosted Supabase services behind an nginx gateway

Date: 2026-12-24. Status: accepted.

## Context
CLAUDE.md G.1 asks for one `docker compose up` that starts the whole system on any laptop, CPU only by default, with a GPU option, multi-stage non-root images and health checks. Development uses the Supabase CLI (`supabase start`), which starts its own containers through the Docker socket and cannot be declared inside a compose file.

The web app needs one Supabase URL that works in the browser and in the server (middleware, route handlers): `NEXT_PUBLIC_SUPABASE_URL` is inlined into the browser bundle at build time.

## Options considered
1. Run the Supabase CLI inside a container with the Docker socket mounted. The CLI bind-mounts host paths into the containers it starts, which differ from the paths inside the CLI container; fragile on Windows, and it gives a container control of the host's Docker.
2. The official self-hosting compose file (`supabase/supabase`, `docker/docker-compose.yml`, read 2026-12-24): Postgres, Auth, PostgREST, Storage, Realtime, Studio, analytics and an Envoy gateway. Complete, but about ten services the app does not use.
3. The four services the app uses (Postgres with pgvector, Auth, PostgREST, Storage), on the same images and versions the CLI runs for this project, behind a small nginx gateway that routes `/auth/v1`, `/rest/v1` and `/storage/v1`.

## Decision
Option 3:
- Images pinned to the CLI's versions (`postgres:17.6.1.136`, `gotrue:v2.190.0`, `postgrest:v14.13`, `storage-api:v1.60.20`): the migrations are tested on exactly these. Role passwords and the token lifetime are set by the two init scripts of the official setup (`docker/db/roles.sql`, `jwt.sql`).
- A one-shot `migrate` job applies `supabase/migrations` in order once Auth and Storage have created their schemas, and records each in `supabase_migrations.schema_migrations`, the CLI's table.
- The gateway publishes port 54341, and the web app shares the gateway's network namespace (`network_mode: service:gateway`), so `http://localhost:54341` reaches the gateway from the browser and from the server alike. The gateway does not check API keys as the CLI's Kong does; every service verifies the JWT itself, and the published ports are bound to 127.0.0.1.
- Keys are the Supabase CLI's public demo values (issuer `supabase-demo`), allow-listed in `.gitleaks.toml`. The stack is for a laptop and the compose file says so.
- CPU by default: Ollama on the CPU and no reranker (hybrid search without the cross-encoder). `docker-compose.gpu.yml` gives Ollama the NVIDIA GPU and adds the reranker image. A compose profile cannot add a GPU reservation to an existing service, hence an override file rather than `--profile gpu`.
- The web image is Next.js standalone output on the distroless `nodejs24-debian13` image (no shell, package manager or npm), pinned by digest and run as `nonroot`; it is built on `node:24.24.0-trixie-slim` (Debian 13, moved from Debian 12 after the container scan). Only `NEXT_PUBLIC_*` settings are baked in, with the local stack's values as defaults; server settings come from the compose environment.
- Published ports are bound to 127.0.0.1. The stack signs tokens with the CLI's public demo secret, so a port reachable from the network would let anyone with the public service-role key read every document.
- The seed job runs with `--if-empty`: it fills the database on the first start and leaves the demo data, and any edit to it, alone afterwards.

## Consequences
- `docker compose up --build` starts the app, its database and the models, and seeds the demo data; the first start downloads about 8 GB of models.
- Realtime, Studio, e-mail and analytics are absent; the app does not use them. Studio stays available in the CLI-based development setup.
- Without the reranker the CPU stack answers from hybrid search alone; its retrieval quality is the "Final hybrid without reranker" row of `docs/RESULTS.md`.
- Two ways to run the database (CLI for development, compose for the stranger's path) must stay on the same image versions; this ADR and the compose file name them.
- The first start showed three differences from the CLI, handled in the stack's files:
  - `roles.sql` sets passwords only for roles this image creates. The official setup's `supabase_functions_admin` comes from a webhooks script this stack does not use, and altering it aborted the database's own initialisation.
  - The `migrate` job loads pgvector's library in each session before a migration. A non-superuser may set `hnsw.iterative_scan` on a function only when the setting is known.
  - PostgREST has no health check: its image has no shell or HTTP client, and `postgrest --ready` refuses the default listen address. The services after it wait for it to start, and `scripts/smoke.sh` calls it through the gateway.
