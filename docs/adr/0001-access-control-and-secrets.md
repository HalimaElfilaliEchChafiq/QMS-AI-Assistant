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
`authenticated` may update only `name`, `picture_url`, `public_data`. A trigger rejects changes to `role` or `criticality_level` made as `authenticated`/`anon`. `admin_set_user_access` checks the caller is admin, refuses self-demotion and writes `audit_trail`. The key column is dropped; `llm_config` is admin-only; the API returns `has_cloud_key`. The local URL is allow-listed in code and by a CHECK constraint.

## Consequences
Two layers must be bypassed to escalate. pgTAP tests guard all of it in CI. Changing the key requires a server restart, which is acceptable for a self-hosted tool.