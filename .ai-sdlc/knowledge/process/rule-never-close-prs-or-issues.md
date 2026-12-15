---
id: rule-never-close-prs-or-issues
trunk: process
type: constraint
value: >-
  Agents never close PRs or issues; the one exception is a CLI-opened PR that is
  byte-identical on main through a landed PR.
confidence: 0.8
authority: inferred
scope: internal
source: CLAUDE.md
observed: '2026-12-15'
decay: durable
relations:
  - type: depends_on
    target: dec-0266
contentHash: aa097559a33b77e808798f6c61d816c7e060b510286d0f0875cfed627df060ca
reverify: Re-check against the current CLAUDE.md and the cited decision entries.
writtenBy: agent
---

