---
id: rule-pattern-c-parent-tree-read-only
trunk: systems
type: constraint
value: >-
  In Pattern C the parent working tree is read-only and stays on main; writes go
  to the task worktree named by AI_SDLC_ACTIVE_TASK_ID or .active-task.
confidence: 0.8
authority: inferred
scope: internal
source: CLAUDE.md
observed: '2026-12-15'
decay: durable
relations:
  - type: supports
    target: dec-0264
contentHash: ebade4ef46605a8bbe516b86870a86c79a7f671899572295807bb0a3bf9c6d35
reverify: Re-check against the current CLAUDE.md and the cited decision entries.
writtenBy: agent
---

