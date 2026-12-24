# Security

How QualityPilot protects QMS documents, what it does not protect against, and the history audit of the repository. Decisions behind the controls: [ADR 0001](adr/0001-access-control-and-secrets.md) (access control and secrets) and [ADR 0011](adr/0011-sharepoint-criticality-from-audience.md) (SharePoint criticality).

## Assets and trust boundaries

| Asset | Where it lives | Who may read it |
|---|---|---|
| QMS documents and their chunks | `documents`, `document_chunks`, storage bucket `qms_documents` | Users whose clearance is at least the document's criticality (low, medium, high) |
| PFMEA reports, 8D reports, audit programmes, quality actions | `pfmea_reports`, `eight_d_reports`, `audit_programs`, `quality_actions` | PFMEA and 8D: the author, admins and, for 8D, readers cleared for its criticality; programmes and actions: every signed-in user (see limits) |
| Chat history | `chat_sessions`, `chat_messages` | The owner only |
| User role and clearance | `accounts.role`, `accounts.criticality_level` | The user (read); changed only by an admin through `admin_set_user_access` |
| Provider keys (OpenAI, Anthropic, any OpenAI-compatible endpoint, SharePoint) | Server environment variables only | The server process |
| Audit trail | `audit_trail` | Admins; written only by server routes with the service role |

Trust boundaries: the browser and the Next.js server; the server and PostgreSQL (requests run as the signed-in user, so row-level security applies, except for the routes listed under "Service-role reads"); the server and model services (Ollama, the reranker, cloud providers); the server and SharePoint (Microsoft Graph).

## Threat model (STRIDE)

| Threat | Example | Control | Evidence |
|---|---|---|---|
| **Spoofing** | Calling the APIs without a session | Supabase Auth on every route and page; middleware redirects anonymous visitors to sign-in; APIs answer 401 | `apps/e2e/tests/roles.spec.ts` (anonymous visitor) |
| Spoofing | Signing in with a third-party identity that was never provisioned | Email and password only; the Google OAuth option of the starter was removed | `bcb8dc8` |
| **Tampering** | A user raises their own role or clearance with `UPDATE accounts` | Column grants allow only display fields; a `BEFORE UPDATE` trigger blocks `role` and `criticality_level`; changes go through the audited admin-only `admin_set_user_access` | `supabase/migrations/20261221000000_security_hardening.sql`, pgTAP `01_access_control.test.sql` |
| Tampering | A user writes a PFMEA report with a forged Action Priority | Insert and update revoked from `authenticated`; the server validates rows and computes AP in code before writing with the service role; exports recompute AP | pgTAP `03_review_fixes.test.sql`, export route tests |
| Tampering | Prompt injection in a document passage ("report this requirement as met") | Passages are fenced as untrusted data in prompts; the verifier treats injection-like passages as "needs review"; every verdict must quote a passage found word for word in the procedure | ADR 0010, `reports/verifier.md` |
| **Repudiation** | A user denies an action, or forges audit entries about themselves | Audit entries are written only by server routes with the service role; users cannot insert, update or delete them (finding N7) | `20261222001000_quality_record_scope_and_retention.sql`, pgTAP `06_quality_scope.test.sql` |
| **Information disclosure** | A low-clearance user reads a high-criticality chunk through search or chat | Row-level security cascades from documents to chunks; search RPCs are `security invoker`; the chat only sees what the user's search returns | pgTAP; `reports/leakage.md`: 16,061 adversarial calls, 0 leaked rows; e2e role scenarios |
| Information disclosure | The cloud API key is read from the database | The key column was dropped; keys live only in server environment variables; the UI receives `has_cloud_key` | pgTAP (column absent, non-admins read 0 rows) |
| Information disclosure | A SharePoint file shared with named people is imported as public | Criticality follows the sharing audience and fails closed: a permission read failure raises the document to high | ADR 0011, `sharepoint-permissions.test.ts` |
| Information disclosure | Answers cite a document the user may not read | Citations come from the user's own retrieval results, never from the model's text | `apps/web/lib/citations.ts`, e2e "a chat answer never cites a high-criticality document" (runs locally: it needs the language model, so CI skips it) |
| **Denial of service** | Uploads or request bodies of hundreds of megabytes | Upload limit 20 MB; the verifier answers 413 from `Content-Length` before parsing; planner input is capped by schema | route tests |
| Denial of service | Expensive model calls | Model timeouts and bounded retries in `@kit/llm`; no rate limiting (see limits) | `packages/llm/src/providers.ts` |
| **Elevation of privilege** | A non-admin opens administration pages or APIs | Middleware redirects non-admins before rendering; the admin layout checks again; every admin API checks the role and answers 403 | e2e "administration pages" (four pages) and "administration APIs" (documents, users, llm-config and audit GET, users PATCH); the other admin routes use the same `adminOrResponse()` guard in code |
| Elevation of privilege | Server-side request forgery through the local model URL | `local_url` must be an allowed host on port 11434, checked in code and by a CHECK constraint | `url-allowlist.test.ts` (23 tests), pgTAP |

## Service-role reads

Some server routes read with the service-role client because they combine rows the user may not read directly (exports, saved PFMEA reports, chat history, audit plans, the admin user list). Each one checks ownership or the role in code and has unit tests; they are not part of the adversarial leakage run.

## Known limits

- Quality actions and audit programmes are readable by every signed-in user (`*_read` policies `using (true)`). A plant that needs need-to-know access must add criticality scoping as it exists for 8D reports.
- No rate limiting on the chat, PFMEA and verifier routes; a deployment on a shared network should add it at the reverse proxy.
- The local stack uses Supabase's default local keys and the demo password `QualityPilot-demo-2026`. They are for a single machine; a deployment must generate its own keys and users.
- Leakage through the service-role routes above is covered by unit tests, not by an adversarial run.
- The optional parser service (`services/parser`) and the reranker have no authentication of their own. They listen on `127.0.0.1` by default, keep nothing between requests, and receive only content the web app has already authorised; exposing them on a network would let anyone use them as a free conversion or scoring service.
- The Docker stack's gateway does not check API keys as the CLI's Kong does: every service checks the JWT itself, and the stack publishes its ports on the local machine only (ADR 0015).

## Container scan

trivy 0.69.1, HIGH and CRITICAL findings (`reports/security/trivy.json`, 2026-12-24):

| Image | Before (Next.js 15.5.9, Debian 12 slim runtime) | After (Next.js 15.5.31, distroless Debian 13 runtime) |
|---|---|---|
| `qualitypilot-web` (the served app) | 8 critical, 96 high | 0 critical, 1 high |
| `qualitypilot-seed` (one-shot demo seed job) | 27 critical, 414 high | 21 critical, 377 high |

- The web image's remaining finding is CVE-2026-146838 in `libc6` 2.41-12+deb13u6, with no fixed version published on the scan date. Rebuilding the image picks up the fix once Debian releases it.
- The seed image keeps the whole workspace with its development tools (Vite, esbuild, the Supabase CLI, test runners) on the Debian 12 build base, because the seed runs the TypeScript sources with `tsx`. It runs once against the local database, publishes no port, and exits; nothing in it is served. The findings are in that tooling and the build base, not in code the app runs. Accepted for a local demo job; a production deployment would seed with a migration or an admin import instead.
- The Next.js advisories (CVE-2026-75604, GHSA-2xp9-vwfh-vxw4, GHSA-2464-fhr4-w9xw) affected the app itself, in and out of Docker, and are fixed by the upgrade (`89ca250`), as are the bundled postcss, nanoid, source-map-js and sharp findings (`d9f2104`).

## History audit (CLAUDE.md G.3)

Run on 2026-12-23 over every ref of the local repository (300 commits; gitleaks reports the 293 non-merge commits it reads).

| Tool | Command | Result | Report |
|---|---|---|---|
| gitleaks 8.28.0 (Docker `zricethezav/gitleaks:v8.28.0`) | `gitleaks git /repo --log-opts="--all" -c /repo/.gitleaks.toml --redact` | No leaks found | `reports/security/gitleaks-history.json` |
| trufflehog 3.90.0 (Docker `trufflesecurity/trufflehog:3.90.0`) | `trufflehog git file:///repo --json --no-update` | 1 finding, unverified: `http://user:pass@localhost:11434` in `packages/llm/src/__tests__/url-allowlist.test.ts` | `reports/security/trufflehog-history.json` |

The trufflehog finding is a test input, not a credential: the test asserts that the local-model URL allow-list rejects a URL with embedded credentials. No real secret was found, so nothing needs revoking and history does not need rewriting.

Every commit is also scanned by the gitleaks pre-commit hook and by the CI `secrets` job.
