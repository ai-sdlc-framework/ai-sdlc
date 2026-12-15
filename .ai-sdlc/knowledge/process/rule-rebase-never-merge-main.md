---
id: rule-rebase-never-merge-main
trunk: process
type: procedure
value: >-
  Update a feature branch by rebasing onto origin/main, never by merging main
  in, and push the rebased branch with force-with-lease only, never plain force.
confidence: 0.8
authority: inferred
scope: internal
source: CLAUDE.md
observed: '2026-12-15'
decay: durable
relations:
  - type: depends_on
    target: dec-0264
contentHash: 657507e7ec97715e20962a64289f61f1366b1d131c93c5d8eb581d9cd922a083
reverify: Re-check against the current CLAUDE.md and the cited decision entries.
writtenBy: agent
---

