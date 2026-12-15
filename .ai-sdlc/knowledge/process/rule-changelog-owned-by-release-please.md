---
id: rule-changelog-owned-by-release-please
trunk: process
type: constraint
value: >-
  CHANGELOG.md is owned by release-please and is never edited by hand; a
  CHANGELOG diff on a feature branch is removed when it conflicts on rebase.
confidence: 0.8
authority: inferred
scope: internal
source: CLAUDE.md
observed: '2026-12-15'
decay: durable
relations:
  - type: supports
    target: dec-0103
  - type: supports
    target: dec-0052
contentHash: bc09f0747cf65782042fb4ff4e27f36cc4662ec7810b19b3a40e7c74d758fc9b
reverify: Re-check against the current CLAUDE.md and the cited decision entries.
writtenBy: agent
---

