---
id: rule-decision-authority-by-class
trunk: process
type: procedure
value: >-
  A planner-authored decision record on main authorizes class (a) and (b)
  decisions for the action it names; class (c) (legal, money, credentials,
  operator-only actions) goes to the operator through cli-decisions escalate.
confidence: 0.8
authority: inferred
scope: internal
source: CLAUDE.md
observed: '2026-12-15'
decay: durable
relations:
  - type: depends_on
    target: dec-0039
  - type: depends_on
    target: dec-0468
contentHash: db4e0521a679b690966876845db0a5e85f31a0c0dc07b7da8f48a2a00b13a6b8
reverify: Re-check against the current CLAUDE.md and the cited decision entries.
writtenBy: agent
---

