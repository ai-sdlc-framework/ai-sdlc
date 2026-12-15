---
id: rule-merge-only-via-merge-cli
trunk: process
type: constraint
value: >-
  A PR merges or is armed only through cli-merge-if-eligible when
  governance.allowMerge permits it; the raw gh pr merge command, with or without
  --auto, is never used.
confidence: 0.8
authority: inferred
scope: internal
source: CLAUDE.md
observed: '2026-12-15'
decay: durable
relations:
  - type: depends_on
    target: dec-0052
  - type: depends_on
    target: dec-0066
  - type: supports
    target: dec-0209
contentHash: 1f01fd6e34bb37c7b5d9e3ef0c544ea74839a018f89cc7dcd8dc716544f6a3e1
reverify: Re-check against the current CLAUDE.md and the cited decision entries.
writtenBy: agent
---

