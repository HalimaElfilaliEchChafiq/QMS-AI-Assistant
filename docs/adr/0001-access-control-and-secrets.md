# 0001. Access control fields and provider secrets

Date: 2026-12-21. Status: accepted.

## Context
Document access depends on `accounts.role` and `accounts.criticality_level`. MakerKit lets every user update their own row, and the table granted UPDATE on all columns, so a user could make themselves admin (reproduced, `reports/baseline/escalation_repro.txt`). The cloud LLM key was stored in plain text in `llm_config` behind a `USING (true)` read policy.

## Options considered
1. Application-level checks only (API routes). Rejected: anyone with the anon key can call PostgREST directly.
2. RLS `WITH CHECK` comparing old and new values. Not possible: RLS cannot see the old row.
3. Column-level grants plus a `BEFORE UPDATE` trigger, with an audited `SECURITY DEFINER` function for admins. Chosen.
4. For the key: Supabase Vault or environment variables. Environment variables chosen: the key is only needed by the server, Vault adds a dependency with no benefit here.

## Decision
- `authenticated` may update only `name`, `picture_url`, `public_data`, and may not insert or delete account rows. A trigger rejects changes to `role` or `criticality_level` made as `authenticated`/`anon`, so the escalation stays blocked even if a column grant is added by mistake (tested by granting the columns temporarily).
- `admin_set_user_access` checks the caller's role, locks the administrator rows, re-checks that the caller is an administrator, refuses self-demotion (which, with the lock, keeps at least one administrator) and writes `audit_trail` in the same transaction. Omitted fields are resolved under the lock. The admin users API calls this function with the caller's session instead of updating the table with the service role.
- PFMEA reports are written only by the server (no INSERT grant for users), so every stored Action Priority was computed by the application.
- Secrets live only in server environment variables, one per vendor and purpose: `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` for chat, `LLM_API_KEY` only together with `LLM_BASE_URL` for another OpenAI-compatible endpoint, plus `EMBEDDING_API_KEY`, `TRANSCRIPTION_API_KEY` and `VISION_API_KEY`. Selecting a vendor in the settings selects its key; there is no fallback from one key to another, so a key is only sent to the vendor it was issued for.
- Nothing that receives a secret is stored in the database: the `cloud_key` column is dropped, and the OpenAI-compatible endpoint comes only from `LLM_BASE_URL`, so an administrator account cannot redirect the server key to another host. `llm_config` is admin-only and the API returns `has_cloud_key`.
- The local Ollama URL is allow-listed in code and by a CHECK constraint: host `localhost`, `127.0.0.1`, `ollama` or `host.docker.internal`, port 11434 only.
- Upstream error bodies are logged on the server and never returned to the browser.

## Consequences
Two layers must be bypassed to escalate. pgTAP tests guard all of it in CI. Changing a key or the OpenAI-compatible endpoint requires a server restart, which is acceptable for a self-hosted tool.
