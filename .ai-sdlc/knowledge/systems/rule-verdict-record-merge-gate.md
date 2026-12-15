---
id: rule-verdict-record-merge-gate
trunk: systems
type: constraint
value: >-
  The merge gate reads a verdict record in refs/ai-sdlc/verdicts; no attestation
  envelope is signed or verified, and schema versions v3 to v6 are refused.
confidence: 0.8
authority: inferred
scope: internal
source: CLAUDE.md
observed: '2026-12-15'
decay: durable
relations:
  - type: depends_on
    target: dec-0284
contentHash: 569f0f860c09875bb5a07ead6d0ee406185ef6c3a83c732d607287ab59c8c76e
reverify: Re-check against the current CLAUDE.md and the cited decision entries.
writtenBy: agent
---

