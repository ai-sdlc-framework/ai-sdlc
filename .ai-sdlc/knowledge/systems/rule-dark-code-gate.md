---
id: rule-dark-code-gate
trunk: systems
type: constraint
value: >-
  pnpm dark-code:check fails on a module with no non-test importer; the baseline
  only shrinks and a finding is never silenced with a token import.
confidence: 0.8
authority: inferred
scope: internal
source: CLAUDE.md
observed: '2026-12-15'
decay: durable
relations:
  - type: depends_on
    target: dec-0027
  - type: supports
    target: dec-0385
contentHash: f3384d30b797adda5a4a18a60db5aa8be9cb74944152f0e2d39a60161df5918b
reverify: Re-check against the current CLAUDE.md and the cited decision entries.
writtenBy: agent
---

