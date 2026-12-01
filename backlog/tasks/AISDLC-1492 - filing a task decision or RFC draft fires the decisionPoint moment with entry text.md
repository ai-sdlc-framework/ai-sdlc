---
id: AISDLC-1492
title: "Filing a task, decision or RFC draft fires the decisionPoint moment with entry text"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - knowledge
  - rfc-0053
dependencies: []
references:
  - ai-sdlc-plugin/hooks/lib/context-surface.js
  - ai-sdlc-plugin/hooks/lib/context-profiles.js
  - ai-sdlc-plugin/plugin.json
  - docs/operations/knowledge-store.md
---

## Description

Requested by the ai-sdlc-enterprise planner (their operator decision DEC-0092 option c). The planner has to see knowledge entry text while it drafts RFCs, tasks and decisions.

On main:
- RFC-0053 lists "decision point" as a moment, and the planner profile lists `decisionPoint` (`lib/context-profiles.js:38`). But it is not in `MOMENTS` or `HOOK_EVENT`, and no hook fires it. Only the DoR gate (`pipeline-cli/src/dor/decision-point.ts`, via `cli-dor-check`) queries at a decision point, and it does so without the hook.
- `toolTouch` treats a Bash command as a free-text query key (`lib/context-surface.js:90`), so `cli-file task` and `cli-decisions add` get no special handling.
- `render()` (`lib/context-surface.js:108-114`) injects only id, score and citations, never entry text.

**Five-step review (requirements first).**
1. Question: the requirement is "when the planner files a task, decision or RFC draft, it sees the text of the relevant entries". The enterprise asked for a new moment. RFC-0053 already defines a decision-point moment that has never been wired, so this task wires that one instead and adds no moment.
2. Delete: no new moment name and no new hook event beyond what the existing hook can see.
3. Simplify: the existing `context-surface` hook recognises three commands, a Bash `cli-file task <path>`, a Bash `cli-decisions add`, and a Write of a new `spec/rfcs/RFC-*.md` draft, and fires `decisionPoint` for them. The query text is the draft's title and body: the task file for `cli-file`, `--summary` and `--option` text for `cli-decisions add`, and the written content for the RFC. Rendering at this moment includes entry text, fetched with `cli-context get`, truncated to fit the moment budget. Other moments render as before.
4. Accelerate: the planner profile gives `decisionPoint` a budget of 3000 tokens. The default and executor profiles do not enable it.
5. Automate: the hook fires it. No skill or prompt has to remember.

## Acceptance Criteria
- [ ] #1 `decisionPoint` is a fired moment. The `context-surface` hook fires it for `cli-file task <path>`, `cli-decisions add ...` and a Write of a new `spec/rfcs/RFC-*.md`, and for nothing else. Tests cover each trigger and one look-alike command that does not fire.
- [ ] #2 The query text is the draft's title and body, as described above. A test checks the query for each trigger.
- [ ] #3 At `decisionPoint` the injected context contains entry text (from `cli-context get`) within the moment budget, truncated per entry when needed, with each entry's id and citation kept. Other moments render as before. Tests cover the budget truncation.
- [ ] #4 The planner profile sets `decisionPoint` to 3000 tokens. The default and executor profiles do not fire it. `.ai-sdlc/context-profiles.yaml` can override it.
- [ ] #5 `docs/operations/knowledge-store.md` documents the moment, its triggers and its budget.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
