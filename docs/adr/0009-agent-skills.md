# 0009. Agent skills used

Date: 2026-12-22. Status: accepted.

## Context
The mission brief (B.8) asks for review skills from Vercel's open-source `vercel-labs/agent-skills` collection, installed for Claude Code at project level and recorded so the setup can be reproduced. Skills are instructions that an agent follows with its full permissions, so each one is read before use.

## Options considered
1. No skills; review against the brief's checklists only. Loses the maintained rule sets (interface guidelines, React performance rules).
2. Install every skill in the collection. Adds Vercel deployment skills to a project that is not deployed on Vercel.
3. Install only the skills the brief lists for a React / Next.js project that is not deployed on Vercel. Chosen.

## Decision
Installed on 2026-12-22 with the `skills` CLI (`npx skills add vercel-labs/agent-skills -s <name> -a claude-code -p -y --copy --no-telemetry`), all from commit `18e8440f8e9eebe072fe1617bf19af957e942a97` of the collection:

| Skill | Why | Reviewed |
|---|---|---|
| `web-design-guidelines` | Accessibility, interaction and UX rules for both visual review passes (C.3) | SKILL.md and the bundled rules file; the rules file matches the SHA-256 the skill pins (`d246b026...0234`) |
| `writing-guidelines` | Prose review of the README and every document in `docs/` before Q7 | SKILL.md; it fetches its rules at use time from the collection's `main` branch, so the fetched rules are read as data and checked against this brief, which wins on conflict (B.8.5) |
| `vercel-react-best-practices` | Performance rules for the front-end code reviews (B.5) | SKILL.md and rule index; markdown only, no scripts |
| `vercel-composition-patterns` | Component API review (boolean-prop sprawl, compound components) | SKILL.md and rules; markdown only, no scripts |

Not installed: `vercel-react-view-transitions` (Part A uses no view transitions), `deploy-to-vercel`, `vercel-optimize` and `vercel-cli-with-tokens` (the project is not deployed on Vercel), `vercel-react-native-skills` (excluded by the brief).

No third-party skills were added.

## Consequences
- `skills-lock.json` is committed and pins the commit and content hash of each skill; `npx skills install` restores them into `.claude/skills/`.
- `.claude/skills/` is gitignored. The vendor files contain emoji in their code examples, which the repository's emoji guard (C.5) rejects; editing them would break the lock hashes, and the brief only requires the lockfile.
- Findings from each skill, and how they were fixed, go to `docs/DESIGN.md` ("Review log") or `docs/AUDIT.md`.
