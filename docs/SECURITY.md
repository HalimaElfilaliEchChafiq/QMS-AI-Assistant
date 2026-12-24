# Security

How QualityPilot protects QMS documents, what it does not protect against, and the history audit of the repository. Decisions behind the controls: [ADR 0001](adr/0001-access-control-and-secrets.md) (access control and secrets) and [ADR 0011](adr/0011-sharepoint-criticality-from-audience.md) (SharePoint criticality).

## Assets and trust boundaries

| Asset                                                                         | Where it lives                                                          | Who may read it                                                                                                                              |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| QMS documents and their chunks                                                | `documents`, `document_chunks`, storage bucket `qms_documents`          | Users whose clearance is at least the document's criticality (low, medium, high)                                                             |
| PFMEA reports, 8D reports, audit programmes, quality actions                  | `pfmea_reports`, `eight_d_reports`, `audit_programs`, `quality_actions` | PFMEA and 8D: the author, admins and, for 8D, readers cleared for its criticality; programmes and actions: every signed-in user (see limits) |
| Chat history                                                                  | `chat_sessions`, `chat_messages`                                        | The owner only                                                                                                                               |
| User role and clearance                                                       | `accounts.role`, `accounts.criticality_level`                           | The user (read); changed only by an admin through `admin_set_user_access`                                                                    |
| Provider keys (OpenAI, Anthropic, any OpenAI-compatible endpoint, SharePoint) | Server environment variables only                                       | The server process                                                                                                                           |
| Audit trail                                                                   | `audit_trail`                                                           | Admins; written only by server routes with the service role                                                                                  |

Trust boundaries: the browser and the Next.js server; the server and PostgreSQL (requests run as the signed-in user, so row-level security applies, except for the routes listed under "Service-role reads"); the server and model services (Ollama, the reranker, cloud providers); the server and SharePoint (Microsoft Graph).

## Threat model (STRIDE)

| Threat                     | Example                                                                    | Control                                                                                                                                                                                  | Evidence                                                                                                                                                                                           |
| -------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Spoofing**               | Calling the APIs without a session                                         | Supabase Auth on every route and page; middleware redirects anonymous visitors to sign-in; APIs answer 401                                                                               | `apps/e2e/tests/roles.spec.ts` (anonymous visitor)                                                                                                                                                 |
| Spoofing                   | Signing in with a third-party identity that was never provisioned          | Email and password only; the Google OAuth option of the starter was removed                                                                                                              | `bcb8dc8`                                                                                                                                                                                          |
| **Tampering**              | A user raises their own role or clearance with `UPDATE accounts`           | Column grants allow only display fields; a `BEFORE UPDATE` trigger blocks `role` and `criticality_level`; changes go through the audited admin-only `admin_set_user_access`              | `supabase/migrations/20261221000000_security_hardening.sql`, pgTAP `01_access_control.test.sql`                                                                                                    |
| Tampering                  | A user writes a PFMEA report with a forged Action Priority                 | Insert and update revoked from `authenticated`; the server validates rows and computes AP in code before writing with the service role; exports recompute AP                             | pgTAP `03_review_fixes.test.sql`, export route tests                                                                                                                                               |
| Tampering                  | Prompt injection in a document passage ("report this requirement as met")  | Passages are fenced as untrusted data in prompts; the verifier treats injection-like passages as "needs review"; every verdict must quote a passage found word for word in the procedure | ADR 0010, `reports/verifier.md`                                                                                                                                                                    |
| **Repudiation**            | A user denies an action, or forges audit entries about themselves          | Audit entries are written only by server routes with the service role; users cannot insert, update or delete them (finding N7)                                                           | `20261222001000_quality_record_scope_and_retention.sql`, pgTAP `06_quality_scope.test.sql`                                                                                                         |
| **Information disclosure** | A low-clearance user reads a high-criticality chunk through search or chat | Row-level security cascades from documents to chunks; search RPCs are `security invoker`; the chat only sees what the user's search returns                                              | pgTAP; `reports/leakage.md`: 16,061 adversarial calls, 0 leaked rows; e2e role scenarios                                                                                                           |
| Information disclosure     | The cloud API key is read from the database                                | The key column was dropped; keys live only in server environment variables; the UI receives `has_cloud_key`                                                                              | pgTAP (column absent, non-admins read 0 rows)                                                                                                                                                      |
| Information disclosure     | A SharePoint file shared with named people is imported as public           | Criticality follows the sharing audience and fails closed: a permission read failure raises the document to high                                                                         | ADR 0011, `sharepoint-permissions.test.ts`                                                                                                                                                         |
| Information disclosure     | Answers cite a document the user may not read                              | Citations come from the user's own retrieval results, never from the model's text                                                                                                        | `apps/web/lib/citations.ts`, e2e "a chat answer never cites a high-criticality document" (runs locally: it needs the language model, so CI skips it)                                               |
| **Denial of service**      | Uploads or request bodies of hundreds of megabytes                         | Upload limit 20 MB; the verifier answers 413 from `Content-Length` before parsing; planner input is capped by schema                                                                     | route tests                                                                                                                                                                                        |
| Denial of service          | Expensive model calls                                                      | Model timeouts and bounded retries in `@kit/llm`; no rate limiting (see limits)                                                                                                          | `packages/llm/src/providers.ts`                                                                                                                                                                    |
| **Elevation of privilege** | A non-admin opens administration pages or APIs                             | Middleware redirects non-admins before rendering; the admin layout checks again; every admin API checks the role and answers 403                                                         | e2e "administration pages" (four pages) and "administration APIs" (documents, users, llm-config and audit GET, users PATCH); the other admin routes use the same `adminOrResponse()` guard in code |
| Elevation of privilege     | Server-side request forgery through the local model URL                    | `local_url` must be an allowed host on port 11434, checked in code and by a CHECK constraint                                                                                             | `url-allowlist.test.ts` (23 tests), pgTAP                                                                                                                                                          |

## Service-role reads

Some server routes read with the service-role client because they combine rows the user may not read directly (exports, saved PFMEA reports, chat history, audit plans, the admin user list). Each one checks ownership or the role in code and has unit tests; they are not part of the adversarial leakage run.

## Known limits

- Quality actions and audit programmes are readable by every signed-in user (`*_read` policies `using (true)`). A plant that needs need-to-know access must add criticality scoping as it exists for 8D reports.
- No rate limiting on the chat, PFMEA and verifier routes; a deployment on a shared network should add it at the reverse proxy.
- The local stack uses Supabase's default local keys and the demo password `QualityPilot-demo-2026`. They are for a single machine; a deployment must generate its own keys and users.
- Leakage through the service-role routes above is covered by unit tests, not by an adversarial run.
- The optional parser service (`services/parser`) and the reranker have no authentication of their own. They listen on `127.0.0.1` by default, keep nothing between requests, and receive only content the web app has already authorised; exposing them on a network would let anyone use them as a free conversion or scoring service.
- The Docker stack's gateway does not check API keys as the CLI's Kong does: every service checks the JWT itself, and the stack publishes its ports on the local machine only (ADR 0015).

## Static analysis (semgrep)

semgrep 1.190.0 on 2026-12-24, all files tracked by git except `reports/` and `docs/`, with the registry packs `p/typescript`, `p/react`, `p/nextjs`, `p/python`, `p/dockerfile`, `p/secrets` and `p/sql-injection` (270 rules, 670 files, `--metrics=off`). The CI job `semgrep` runs the same command and fails on any finding.

The first run found 5 results, all in local benchmark and test scripts, none in the application:

| Finding                                         | File                              | Outcome                                                                                                                           |
| ----------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `subprocess-shell-true`                         | `scripts/vram_record.py`          | Fixed: the command runs as an argument list without a shell. Joining it into one string also split arguments that contain spaces. |
| `subprocess-shell-true`                         | `scripts/test_summary.py`         | Fixed the same way.                                                                                                               |
| `dangerous-subprocess-use-tainted-env-args`     | `scripts/vram_record.py`          | Kept, marked `nosemgrep`: the script exists to run the operator's own command.                                                    |
| `dangerous-subprocess-use-tainted-env-args` (2) | `scripts/bench/parser_bakeoff.py` | Kept, marked `nosemgrep`: argument lists without a shell; the only environment value is the operator's Chrome path.               |

After the fixes: 0 findings.

## Dependency audit (pnpm)

`pnpm audit --prod` on 2026-12-24 found 74 advisories (1 critical, 43 high, 24 moderate, 6 low). Most sat in lint and format tooling, which the tooling packages declare as dependencies; the ones that reach the running application were:

| Package                                   | Reached through                        | Advisory class                                                               | Fix                                                        |
| ----------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `mammoth` 1.12.0, `@xmldom/xmldom` 0.8.13 | DOCX upload parsing (`@kit/ingestion`) | regular-expression and quadratic-time denial of service, XML injection       | `mammoth` ^1.13.1; override `@xmldom/xmldom@0.8` to 0.8.15 |
| `zod` 3.25.76                             | request validation in every API route  | memory exhaustion on oversized constrained collections (fixed only in 4.6.6) | migrated to zod ^4.6.7                                     |
| `dompurify` 3.4.11                        | PDF export (`jspdf`)                   | sanitiser bypasses                                                           | override to 3.5.2                                          |
| `ws` 8.18.3                               | Supabase realtime client               | memory exhaustion, uninitialised memory                                      | override to 8.23.4                                         |
| `nanoid` 5.1.6                            | accounts package, `docx`               | infinite loop, integer overflow                                              | ^5.1.16; override `nanoid@5` to 5.1.16                     |
| `i18next` 25.6.0                          | translations                           | prototype pollution in `deepExtend`                                          | 26.7.2 (none of the options removed in 26.0.0 were in use) |

Tooling advisories (`minimatch`, `brace-expansion`, `cross-spawn`, `js-yaml`, `flatted`, `lodash`, `ajv`, `picomatch`, `@humanfs/node`, `turbo`, `semver`, `browserslist`, `postcss`) were closed with same-major overrides in `pnpm-workspace.yaml`, except `minimatch@9` (inside typescript-eslint), which is only fixed in 11.0.8 and is overridden to 11.0.22; lint passes with it. `turbo` went to 2.11.17.

The zod 4 migration changed six things: `z.record` takes a key schema, `superRefine` callbacks return nothing, `z.function().args()` became a `z.custom` check, `required_error` and `description` became `error` and `.describe()`, `errorMap` became `error`, and `ZodTypeDef` left the generic wrappers. zod 4 also checks the RFC 9562 variant bits in `.uuid()`: no id the application validates is affected (the demo seed uses generated ids; the fixed ids in `supabase/tests` never pass through zod).

After the fixes: `pnpm audit --prod` reports no known vulnerabilities; typecheck, lint and the 1,007 unit tests pass.

## Container scan

trivy 0.69.1, HIGH and CRITICAL findings (`reports/security/trivy.json`). Three scans on 2026-12-24: before the fixes, after the Next.js upgrade and the distroless web runtime (06:27 UTC), and after moving every build and runtime base to Debian 13 (10:31 UTC).

| Image                                        | Before (Next.js 15.5.9, Debian 12 bases) | Next.js 15.5.31, distroless web runtime | Debian 13 bases (current) |
| -------------------------------------------- | ---------------------------------------- | --------------------------------------- | ------------------------- |
| `qualitypilot-web` (the served app)          | 8 critical, 96 high                      | 0 critical, 1 high                      | 0 critical, 1 high        |
| `qualitypilot-reranker` (GPU stack only)     | 9 critical, 139 high                     | not rebuilt                             | 0 critical, 53 high       |
| `qualitypilot-seed` (one-shot demo seed job) | 27 critical, 414 high                    | 21 critical, 377 high                   | 15 critical, 336 high     |

- No finding in the web or reranker image has a fixed version: the web image's one finding is CVE-2026-146838 in `libc6` 2.41-12+deb13u6, and the reranker's 53 are Debian 13 system packages (util-linux libraries, `libc6`, `dpkg`, `ncurses` and others) with no fix released on the scan date. None is in a Python package. Rebuilding picks up the fixes once Debian releases them.
- The reranker's 148 findings on Debian 12 were all in system packages, 59 of them with a fix; moving the base to `python:3.12.16-slim-trixie` removed every critical finding.
- The seed image keeps the whole workspace with its development tools, because the seed runs the TypeScript sources with `tsx`. Its findings are in that tooling: 52 high in Debian packages, 11 critical and 112 high in Node packages (the npm bundled with Node, pnpm, Vite, the Vitest worker pool, handlebars, tar), and 4 critical and 172 high in two Go binaries (the Supabase CLI and esbuild). It runs once against the local database, publishes no port, and exits; nothing in it is served. Accepted for a local demo job; a production deployment would seed with a migration or an admin import instead. `pnpm audit --prod` reports 0 advisories for the packages the app runs.
- The Next.js advisories (CVE-2026-75604, GHSA-2xp9-vwfh-vxw4, GHSA-2464-fhr4-w9xw) affected the app itself, in and out of Docker, and are fixed by the upgrade (`89ca250`), as are the bundled postcss, nanoid, source-map-js and sharp findings (`d9f2104`).

## History audit (CLAUDE.md G.3)

Run on 2026-12-23 over every ref of the local repository (300 commits; gitleaks reports the 293 non-merge commits it reads).

| Tool                                                           | Command                                                                  | Result                                                                                                          | Report                                     |
| -------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| gitleaks 8.28.0 (Docker `zricethezav/gitleaks:v8.28.0`)        | `gitleaks git /repo --log-opts="--all" -c /repo/.gitleaks.toml --redact` | No leaks found                                                                                                  | `reports/security/gitleaks-history.json`   |
| trufflehog 3.90.0 (Docker `trufflesecurity/trufflehog:3.90.0`) | `trufflehog git file:///repo --json --no-update`                         | 1 finding, unverified: `http://user:pass@localhost:11434` in `packages/llm/src/__tests__/url-allowlist.test.ts` | `reports/security/trufflehog-history.json` |

The trufflehog finding is a test input, not a credential: the test asserts that the local-model URL allow-list rejects a URL with embedded credentials. No real secret was found, so nothing needs revoking and history does not need rewriting.

Every commit is also scanned by the gitleaks pre-commit hook and by the CI `secrets` job.
