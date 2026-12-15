---
id: rule-local-verify-affected-tests-only
trunk: systems
type: procedure
value: >-
  Local verify and pre-push run only the affected tests; CI runs the full suite,
  and coverage blocks a merge only in CI with an early copy at pre-push.
confidence: 0.8
authority: inferred
scope: internal
source: CLAUDE.md
observed: '2026-12-15'
decay: durable
relations:
  - type: depends_on
    target: dec-0423
  - type: depends_on
    target: dec-0282
contentHash: 59e532f8b4cbed1855cf546ef3be1d483080d3848cd5fd84babf2dbdb8531047
reverify: Re-check against the current CLAUDE.md and the cited decision entries.
writtenBy: agent
---

