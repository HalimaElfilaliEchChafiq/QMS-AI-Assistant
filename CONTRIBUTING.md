# Contributing

QualityPilot is a portfolio project. Issues and pull requests are welcome; this page says how the repository is kept consistent.

## Set up
Follow "Local development without Docker" in the [README](README.md): `scripts/setup.ps1` on Windows, `scripts/setup.sh` on macOS and Linux.

## Before a pull request
Run `scripts/test.ps1` or `scripts/test.sh`. It runs lint, type checks, unit tests, the database tests (pgTAP) and the guards against hard-coded colours, emoji and marketing copy. Run `pnpm test:e2e` when the change touches a user journey.

## Rules the checks do not catch
- English only, in code, docs and the interface.
- Every number shown in the README, the docs or the interface comes from a report under `reports/` and is listed in `docs/RESULTS.md` (`pnpm --filter @kit/eval results`).
- A significant decision gets an architecture decision record in `docs/adr/`.
- Database changes go in a new migration; committed migrations are never edited.
- Commit messages follow Conventional Commits (`feat(pfmea): ...`).
