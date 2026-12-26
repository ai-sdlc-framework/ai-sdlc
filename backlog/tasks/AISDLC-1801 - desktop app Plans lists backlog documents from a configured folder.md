---
id: AISDLC-1801
title: 'feat(desktop-app): the Plans screen lists backlog documents from a configured folder'
status: To Do
assignee: []
created_date: '2026-12-26'
labels:
  - desktop-app
  - pipeline-cli
  - control-service
priority: medium
dependencies:
  - AISDLC-1746
references:
  - pipeline-cli/src/read-seam/rfcs.ts
  - pipeline-cli/src/import-spec/config.ts
  - control-contract/src/calls.ts
  - control-service/src/handlers.ts
  - desktop-app/src/views/RfcsView.tsx
---

## Description

**Problem.** The operator asked on 2026-12-26 for the plans of a project that keeps them as Backlog.md documents (`backlog/docs/doc-N - Title.md`) to show on the Plans screen. The screen is empty for that project.

**Cause.** `listRfcs` in `pipeline-cli/src/read-seam/rfcs.ts` calls `buildRfcIndex`, which skips every file whose name does not start with `rfc-`. The folder can already be set with `rfc-scaffold.rfcDir` in `.ai-sdlc/adopter-authoring.yaml`, but that does not help: `buildRfcIndex` was run against that project's `backlog/docs` on 2026-12-26 and returned 0 entries from 93 files.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator asked for it, and AISDLC-1608 fixed that a plan is an RFC, which does not hold for a project that writes plans as documents. 2. Deleted: no new plan file format, no new screen, no copy of the documents. 3. Simplified: one config key and one more source for the existing calls. 4. Accelerated: nothing. 5. Automated: nothing.

- Add an optional key `plans.docsDir` to `.ai-sdlc/adopter-authoring.yaml`. Without it nothing changes. A path that leaves the project root is refused.
- With it set, `rfcs.list`, `rfcs.show` and `rfcs.detail` also return the `doc-N` files of that folder. The id and title come from the frontmatter; the stage is the frontmatter `status`, or `no status` when it is absent.
- Documents with status `superseded` or `archived` sort after all others. The list says how many there are.
- The detail shows a **Goal** line: the first paragraph under a Goal, Goals, Objective or Outcome heading. When there is no such heading it says "No goal section".
- A task is linked to a document when its `references:` or `documentation:` names `doc-N` as a whole id, so `doc-2` does not match `doc-25`.
- `buildRfcIndex` keeps its `rfc-` rule, because `cli-rfc index` uses it too.

## Acceptance Criteria

- [ ] #1 Without `plans.docsDir` the three calls return the same result as before (test).
- [ ] #2 With it set, a fixture folder of `doc-N` files is listed with id, title and stage, and a file without a `status` is listed too (test).
- [ ] #3 Superseded and archived documents come last, across pages (test).
- [ ] #4 The detail returns the goal text, or states that there is no goal section, and stays within the existing size bounds (test).
- [ ] #5 Task links match whole ids only (test with `doc-2` and `doc-25`).
- [ ] #6 A `docsDir` outside the project root, also through a symlink, is refused (test).
- [ ] #7 The Plans screen shows the documents and the goal line (render test with sample data).
- [ ] #8 The key is documented beside `rfc-scaffold.rfcDir`.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator request in the planner session, 2026-12-26. Follows AISDLC-1608 and AISDLC-1657.
- **Knowledge store.** `cli-context query` for "desktop app plans view documents" returned no entries on 2026-12-26.
- **After release.** The project sets `plans.docsDir: backlog/docs` itself.
- **Control.** Read-only display. It weakens no check.
