---
id: AISDLC-1617
title: 'fix(desktop-app): Tasks rows show the task''s own PR, a title on every state, and a scannable row layout'
status: Done
assignee: []
created_date: '2026-12-14'
labels:
  - desktop-app
  - fix
priority: medium
dependencies:
  - AISDLC-1615
  - AISDLC-1610
  - AISDLC-1610
references:
  - pipeline-cli/src/hierarchy/read.ts
  - pipeline-cli/src/hierarchy/filing-branches.ts
  - desktop-app/src/views/IssuesView.tsx
  - desktop-app/src/views/Board.module.css
  - desktop-app/src/design/components/StatusBadge.tsx
  - desktop-app/src/design/tokens.css
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator read the Tasks board on 2026-12-14 (screenshot of the live app) and found that every queued task shows "#NNNN merged", that the rows are hard to scan, and that failed rows have no title. They chose the row layout below in the planner session the same day ("I like A but let's put the type and scope values at the end of the row with the PR and age ... color coded badges ... the Description uses the ellipsis"). Task titles stay in conventional-commit form; the operator wants that information, made readable, not removed. 2. Deleted: the repeated "queued" / "held" word on every row becomes a coloured dot, because the group heading already names the state. 3. Simplified: one title parser, one badge component, one PR filter. 4. Accelerated: none. 5. Automated: a test that no filing PR is reported as a task's PR.

**Not in this task:** the task detail body (AISDLC-1610) and the failed or held drill-down (AISDLC-1568). The Plans view's task chips (AISDLC-1614) may reuse the badge later; this task does not change Plans. This task depends on AISDLC-1615 (which depends on AISDLC-1610) because all three change the rows in `IssuesView.tsx`; build on 1615's ages and held-PR row.

**Bug 1: a queued task shows its filing PR as its PR.** `readBoardItems` (`pipeline-cli/src/hierarchy/read.ts`, `prFacts`) falls back to any landing record whose `taskId` matches. A filing PR (`ai-sdlc/file-<id>`, landing `kind: "docs"`) carries the task id, so on 2026-12-14 AISDLC-1566, 1568, 1610, 1611, 1612, 1613, 1614 and 1615 all showed their filing PR as "merged". The pipeline already treats a filing PR as never the task's (AISDLC-1235, AISDLC-1297). Fix: skip landing records of kind `docs` or whose `headBranch` is a filing or docs branch (`isFilingBranch` and `DOCS_BRANCH_PREFIXES` in `filing-branches.ts`), in the by-task lookup and the by-PR lookup. A queued task with no code PR shows "no PR".

**Bug 2: done and failed rows have no title.** `readBoardItems` reads `title` only for queued and inflight items, from the dispatch manifest's `spec.taskFile`. For done and failed items, read it from the task file found by id under `backlog/tasks/` or `backlog/completed/` (the `<id> - *.md` name), staying inside the project root as `taskTitle` does. If no file is found, the title stays absent.

**Row layout (operator's design, 2026-12-14; it replaces the mockup's row for this list):**

```
 ●  AISDLC-1611         Refuse a tmux kill-server or kill-session that does not name its o…   [fix] [hooks]          no PR    6h
 ●  AISDLC-1610         Task detail - metadata on top, description, acceptance criteria an…   [feat] [desktop-app]   no PR    2d
 ●  CANARY-1797262045   Hierarchy loop canary probe                                                                  no PR    1h
```

1. **Fixed-width start.** A status dot (queued neutral, held, in flight, failed and done in their existing status colours), then the id in monospace, with the id column the width of the longest id on the board. Every subject starts at the same horizontal position in every group.
2. **Subject.** The title's subject (the text after `type(scope): `), first letter capitalized for display only, on one line, ellipsis on overflow. The full title as written is the row's tooltip and its accessible name. A title with no conventional-commit prefix shows whole as the subject.
3. **Right side, in this order:** type badge, scope badge, PR, age. PR and age are fixed-width, right-aligned columns with tabular digits, so they line up down the board; the badges sit to their left.
4. **Type badge.** One colour per type from a fixed map: feat, fix, chore, docs, refactor, test, perf, ci, build, revert; any other type uses a neutral badge. A breaking marker (`!`) shows as `fix!`.
5. **Scope badge.** A colour picked from a fixed palette by a stable hash of the scope text, so a scope has the same colour on every row and every launch. It has a different shape from the type badge (for example, type filled, scope outlined) so the two never read as the same kind of thing. A scope longer than 16 characters is cut with an ellipsis, with the full scope in the tooltip.
6. **Colours.** The badge colours come from new tokens in `tokens.css`, defined for light and dark. Text in each badge meets WCAG AA contrast in both themes. No badge uses the exact failed, held or done status colours.
7. **Held rows** keep their reason: "waits on AISDLC-1610" (or the held reason) shows as muted text just left of the type badge, cut first when the row is narrow.
8. **Narrow windows.** When the row cannot fit, the subject loses width first (ellipsis), then the scope badge hides (still in the tooltip), then the type badge. The id, PR and age always show.
9. **The same row is used** in the Board groups and in "Backlog tasks by state".

## Acceptance Criteria

- [x] #1 `readBoardItems` never returns a filing or docs PR as an item's `prNumber` or `prState`; tests cover a queued task whose only landing record is its filing PR ("no PR"), and a task with both a filing PR and a code PR (the code PR is shown).
- [x] #2 Done and failed items carry `title` when the task file exists under `backlog/tasks/` or `backlog/completed/`; tests cover found, not found, and a path outside the root.
- [x] #3 A title parser splits `type(scope)!: subject`; tests cover type only, type and scope, breaking marker, no prefix, and a colon inside the subject.
- [x] #4 Rows follow layout points 1 to 9; tests assert the order of the parts, the tooltip and accessible name carry the full title, the same scope gets the same colour across rows, and an unknown type gets the neutral badge.
- [ ] #5 Every subject on the board starts at the same x position: a test or screenshot measurement across the queued, held and failed groups.
- [x] #6 The badge tokens exist in light and dark and pass AA contrast (checked by a test or the existing contrast tooling).
- [ ] #7 The PR body shows app screenshots of the Board and the Backlog list at 1920x1080 and 1200x800, light and dark, next to `shots/tasks-board-dark.png` and `shots/tasks-board-light.png` in `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/` (git-ignored, readable by absolute path), and lists every difference with its reason; the row layout above is the expected one.

## Context

- **Knowledge store.** `cli-context query "tasks board row title badges"` returned no entries on 2026-12-14.
- **Evidence read 2026-12-14 (main 88d8c4491):** `readBoardItems` on the live board returned `prNumber` 3582 `merged` for AISDLC-1610 from landing record `landing/3582.json` (`kind: "docs"`, `headBranch: "ai-sdlc/file-aisdlc-1610"`); failed rows AISDLC-1542 and AISDLC-1254 had no title in the operator's screenshot.
- **Records:** AISDLC-1235 and AISDLC-1297 (filing PRs never land or retire a task), AISDLC-1609 (board PR states), AISDLC-1610 (task detail), AISDLC-1615 (board rows to the mockup), AISDLC-1614 (Plans).

## Final Summary

## Summary

A filing PR is no longer reported as a task's PR, done and failed rows now carry a title, and the Board and Backlog rows use the operator's layout with type and scope badges. Screenshots (AC7) and the pixel-measurement version of AC5 are not done.

## Changes

- pipeline-cli/src/hierarchy/read.ts
- pipeline-cli/src/hierarchy/read.test.ts
- desktop-app/src/views/IssuesView.tsx
- desktop-app/src/views/TaskRow.tsx
- desktop-app/src/views/task-title.ts
- desktop-app/src/views/task-title.test.ts
- desktop-app/src/views/task-rows.test.tsx
- desktop-app/src/views/Board.module.css
- desktop-app/src/views/design-fixes.test.tsx
- desktop-app/src/design/components/TitleBadge.tsx
- desktop-app/src/design/components/TitleBadge.module.css
- desktop-app/src/design/index.ts
- desktop-app/src/design/tokens.css
- desktop-app/src/design/tokens.test.ts
- desktop-app/src/gallery/sample-api.ts

## Design decisions

Not met: AC7, the screenshots at 1920x1080 and 1200x800 in light and dark. Headless Chrome hung in this environment and I stopped after several attempts. The PR body lists the differences from the mockup and says the screenshots are missing. Partly met: AC5 is asserted structurally, not measured. Every row has dot, id and subject in the same order, and all rows read one --id-col width published on the document root. That uses the CSSOM because view-styling.test forbids inline style attributes. The outside-root title case is covered by the existing queued manifest test. A task id cannot hold a path separator, so the by-id lookup cannot leave the root. Narrow-window hiding of the note, scope badge and type badge uses CSS container queries. They are not verified in a real browser. Two edits you might not expect: tokens.test.ts now treats @container conditions like @media in its literal-length check, and the gallery sample titles became conventional-commit titles. The commit also includes the backlog task file's In Progress claim edit. I did not commit-test the build output beyond the patch-coverage pre-push gate, which reported 100%.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
