# 0009. Review rule sets

Date: 2026-12-22. Status: accepted.

## Context

Code, interface and documentation reviews need written rules, or each review checks something different. Vercel publishes maintained rule sets for web interfaces, React performance, component composition and technical writing in its open-source `vercel-labs/agent-skills` collection.

## Options considered

1. Ad hoc reviews against a personal checklist. Nothing to cite when a finding is disputed.
2. Every rule set in the collection. Adds deployment rules for a platform this project does not use.
3. Only the rule sets that apply to a React / Next.js application that is not deployed on Vercel. Chosen.

## Decision

Four rule sets, all from commit `18e8440f8e9eebe072fe1617bf19af957e942a97` of the collection, read in full before use:

| Rule set                      | Used for                                                              |
| ----------------------------- | --------------------------------------------------------------------- |
| `web-design-guidelines`       | Accessibility, interaction and UX checks in both visual review passes |
| `writing-guidelines`          | Prose review of the README and every document in `docs/`              |
| `vercel-react-best-practices` | Performance checks in the front-end code reviews                      |
| `vercel-composition-patterns` | Component API checks (boolean-prop sprawl, compound components)       |

Not used: the view-transition rules (the app has no page transitions) and the deployment rules (the project is not deployed on Vercel).

## Consequences

- The rule sets are a reviewer's tool, not part of the product: they are not vendored into the repository.
- Findings from each review, and how they were fixed, are in `docs/DESIGN.md` ("Review log") and `docs/AUDIT.md`.
