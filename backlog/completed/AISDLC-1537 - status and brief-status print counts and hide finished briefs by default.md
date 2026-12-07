---
id: AISDLC-1537
title: "cli-hierarchy status prints counts instead of id lists and brief-status hides finished briefs by default"
status: Done
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - context-budget
dependencies: []
references:
  - pipeline-cli/src/hierarchy/status.ts
  - pipeline-cli/src/hierarchy/brief-status.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - ai-sdlc-plugin/commands/planner.md
  - docs/operations/cli-hierarchy.md
---

## Description

The planner command runs `cli-hierarchy status` and `brief-status` on every start. In arcana-website (plugin 0.50.0, 2026-12-07) `status` printed 6.7 KB and `brief-status` 128 lines; in this repo `brief-status` printed 398 lines (16.9 KB), almost all finished briefs.

- `status` prints every unbriefed id (`status.ts:650-654`), every unbriefed waiting id with its dependencies (`status.ts:655-658`), one `held:` line per task and dependency (`status.ts:691`), and a call count per session (`formatGhCalls`, `status.ts:829-843`). It has only `--json` and `--check`.
- `brief-status` (`brief-status.ts:24-46`) prints one line per brief file, finished or not, and takes no flags.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: the planner must see what waits on it and what is in flight (AISDLC-1475 added the unbriefed dependencies; aisdlc-668.4 added `brief-status`). It needs the counts and the exceptions, not every id. 2. Deleted: finished briefs from the default `brief-status`; per-id lists from the default `status`. 3. Simplified: count lines with the flag that lists the ids. 4. Accelerated: a smaller orientation for every planner start. 5. Automated: byte-budget tests on both commands.

- `status` prints `N unbriefed, M waiting (--ids lists them)` and one `held: N tasks waiting on dependencies (--ids lists them)` line by default; `--ids` restores today's lists. `held for planner:` lines, `blocked:` lines, open PRs, budget, executor cap and health lines are unchanged.
- The gh calls line prints the total, the three largest callers and `N more`; `--ids` prints every session.
- `brief-status` prints only briefs with work not done, then `N finished briefs hidden (--all lists them)`; `--all` restores today's output.
- `--json` output is unchanged for both.

## Context

No knowledge entries matched (`cli-context query "handoff read output size planner context budget"`). Source: upstream report from the arcana-website planner, 2026-12-07; re-measured in this repo. Related, Done: AISDLC-1475 (unbriefed dependencies), aisdlc-668.4 (`brief-status`), AISDLC-1440 (gh call volume). Siblings: AISDLC-1535 and AISDLC-1536.

## Acceptance Criteria
- [x] #1 Default `status` prints the unbriefed, waiting and held counts and no per-id lists; `--ids` prints today's lists (tests).
- [x] #2 `held for planner:` and `blocked:` lines still print one per item by default (test).
- [x] #3 The gh calls line shows the total, three callers and `N more` by default and every session with `--ids` (test).
- [x] #4 Default `brief-status` omits fully done briefs and prints the hidden count; `--all` lists every brief (tests).
- [x] #5 `--json` output of both commands is unchanged (test).
- [x] #6 A test with 60 unbriefed ids, 30 held tasks, 12 sessions and 150 briefs (140 finished) fails when default `status` exceeds 3,000 bytes or default `brief-status` exceeds 2,000 bytes.
- [x] #7 `ai-sdlc-plugin/commands/planner.md` and `docs/operations/cli-hierarchy.md` describe the defaults, `--ids` and `--all`.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

`cli-hierarchy status` now prints unbriefed, waiting and held counts, and a gh calls line with the total, three callers and `N more`; `--ids` lists everything. `brief-status` hides finished briefs and prints how many; `--all` lists every brief. Draft PR 3371 is open.

## Changes

- pipeline-cli/src/hierarchy/status.ts
- pipeline-cli/src/hierarchy/brief-status.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/orientation-size.test.ts
- pipeline-cli/src/hierarchy/hierarchy.test.ts
- pipeline-cli/src/hierarchy/held-triage.test.ts
- ai-sdlc-plugin/commands/planner.md
- docs/operations/cli-hierarchy.md

## Design decisions

Worktree: /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1537. The task file's status change to In Progress was already uncommitted in the worktree; I left it unstaged for the orchestrator. After the full lint, test and format run I moved one line within planner.md; I re-ran prettier on it and the planner command tests, and both passed. `brief-status --json` has no JSON form, so it prints every brief as it did before. Unreadable briefs and 0-of-0 briefs stay visible by default. The held count is of distinct tasks, not task and dependency rows. The byte-budget test uses 12 roster sessions with short names plus 12 gh callers; longer roster names would take more bytes, since the roster table is unchanged. On this repository's board, default `brief-status` now prints 41 lines (1.8 KB). Noticed and not changed: in pipeline-cli/src/hierarchy/status.ts, the empty-roster branch of formatStatus spreads stuckClaimLines twice, so each stuck claim line prints twice there.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-dispatch reentry-note: --note-file could not be read)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
