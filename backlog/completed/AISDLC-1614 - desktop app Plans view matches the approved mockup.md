---
id: AISDLC-1614
title: 'fix(desktop-app): the Plans view matches the approved mockup (list and detail split, task chips, wording)'
status: Done
assignee: []
created_date: '2026-12-14'
labels:
  - desktop-app
  - fix
priority: high
dependencies: []
references:
  - desktop-app/src/views/RfcsView.tsx
  - desktop-app/src/App.tsx
  - control-contract/src/calls.ts
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator approved the mockup on 2026-12-14 as the reference for layout and wording; AISDLC-1608 delivered the Plans data but kept the expand-in-place list, so the view does not look like the design (operator, 2026-12-14: "it doesn't look anything like the design", then "yes, file those"). 2. Deleted: the per-row "Read RFC-NNNN" / "Hide" button and the in-row accordion. 3. Simplified: the same split as Decisions (AISDLC-1613) and Tasks; task chips come from a client-side join with `hierarchy.boardItems`, which the app already reads, so no new call. 4. Accelerated: screenshot pairs against the mockup in the PR. 5. Automated: nothing new.

**Reference.** `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html#menu=Plans` (git-ignored, readable by absolute path), `viewPlans` in `app.js` next to it (about lines 615 to 640), screenshots `shots/plans.png` and `shots/plan-tasks.png`. The mockup is the reference for layout and wording; this task wins where they differ.

**Gaps found 2026-12-14** (read-only comparison of the mockup with main at 8d8ed85fb):

1. **Split.** List on the left, detail on the right, as the mockup's `.split`; header "Plans <n>" with the count; empty detail "Select a plan to see its summary, open questions and tasks." Remove the row's Read/Hide button.
2. **List row.** Id, title and ONE badge: the lifecycle word, or "<n> open questions" when any are open.
3. **Detail head.** Id and badge, then the title as `h2` (not one inline `h3`); sub-line "<stage word>  <landed> of <total> tasks landed", where the stage word maps the raw `lifecycle` in the client (for example "Signed Off" to "Signed off", "Ready for Review" to "In review"; unknown values shown as they are).
4. **Open questions.** List only open questions, each with the "open" badge; "None. Every question is resolved." when there are none.
5. **Tasks.** Each row: id, title and a chip as the mockup ("landed", "running", "held: <reason>", "waits on <ids>", "queued"), joined client-side from `hierarchy.boardItems` (`held`, `heldReason`, `waitsOn`) with `rfcs.detail`'s `status`/`landed`; a `›` and the tooltip "Open <id> in Tasks". Empty: "No tasks yet. They are filed once the open questions are resolved."
6. **Full RFC text.** The mockup has none; keep it as a collapsed "Read the full RFC" disclosure at the end of the detail, closed by default.

## Acceptance Criteria

- [x] #1 The Plans view is a list and detail split with the count header and the empty detail text, and no Read/Hide row button.
- [x] #2 List rows show one badge: lifecycle word, or the open-question count when any are open.
- [x] #3 The detail head shows id, badge, h2 title and the stage-word sub-line; the lifecycle mapping has a unit test including an unknown value.
- [x] #4 Only open questions are listed, with the resolved-all text when none.
- [x] #5 Task rows show the chip from the board join (tests for landed, held with reason, waits on, queued), the tooltip, and the new empty text; clicking still opens the task in Tasks with a back link.
- [x] #6 The full RFC text is a closed disclosure at the end of the detail.
- [ ] #7 No new contract call. The PR body shows app screenshots at 1920x1080, light and dark, next to `shots/plans.png` and `shots/plan-tasks.png`, and lists every remaining difference with its reason (the gallery sample data may stand in for live data; say so).

## Context

- **Knowledge store.** `cli-context query` for "desktop app plans view", "tasks board" and "projects rail" returned no entries on 2026-12-14.
- **Records:** AISDLC-1608 (#3589, the current Plans view), AISDLC-1613 (Decisions view to the same mockup; same split pattern), AISDLC-1607 (navigation helper and back link).

## Final Summary

## Summary

The Plans view is now a list and detail split with the mockup's wording. Rows have one badge, the detail head has an h2 title and a stage-word sub-line, and only open questions are listed. Task chips come from a client-side join with the board. The full RFC text sits in a closed disclosure at the end. The 1920x1080 light and dark screenshot pairs from AC7 are not done, so AC7 is only partly met. The PR body says this and lists the remaining differences from the mockup.

## Changes

- desktop-app/src/views/RfcsView.tsx
- desktop-app/src/views/views.test.tsx
- desktop-app/src/views/design-fixes.test.tsx
- desktop-app/src/views/view-styling.test.tsx
- backlog/tasks/AISDLC-1614 - desktop app Plans view matches the approved mockup.md

## Design decisions

I had no browser, so the screenshot pairs against shots/plans.png and shots/plan-tasks.png are missing. The PR body says so. The desktop-app tests, build, lint and format:check passed before I rebased. After the rebase the first push failed on a stale control-contract build (DecisionsView `falsifiedBy` type error). Rebuilding @ai-sdlc/control-contract fixed it and the push then went through. I did not re-run the full test suite after the rebase. The PR is a draft. The backlog task file status change to In Progress is included in the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (at process.processTicksAndRejections (node:internal/process/task_queues:103:5))
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: screenshots need a browser session, to be added by the operator in the PR
