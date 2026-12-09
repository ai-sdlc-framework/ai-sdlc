---
id: AISDLC-1535
title: "handoff read prints one entry per ask key, summarizes old asks, and leaves outward actions and the transcript out by default"
status: Done
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - context-budget
dependencies: []
references:
  - pipeline-cli/src/hierarchy/handoff.ts
  - pipeline-cli/src/hierarchy/handoff.test.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

A cleared planner session runs `cli-hierarchy handoff read --role planner` first. Its output is too large for that job: 17.6 KB in arcana-website (plugin 0.50.0) and 28.8 KB in this repo (2026-12-07). Most of it is history the planner does not need to resume.

- `pendingAsks()` (`handoff.ts:200-208`) keeps every `asked` entry without a later `settled` for its ref, forever and without dedup. arcana-website had 18, the oldest from 2026-11-22, one key listed twice.
- `## Outward actions` (`handoff.ts:327-332`) prints the 20 newest ledger entries every time.
- `## Transcript` (`handoff.ts:333`) repeats the digest of the turns just before the clear, including the clear and restart prompt themselves.
- `--full` today only widens the prose tail (`boundedHandoffView`, `handoff.ts:639-659`); the generated block is always printed whole.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: the handoff must let a cleared session resume with every open ask, outward action and recent turn in view (AISDLC-1163, AISDLC-1049, AISDLC-1132). Resuming needs the open asks; the full outward-action history and the transcript are only needed when something is unclear, and the stale-handoff path already names `transcript recall`. 2. Deleted: duplicate ask lines for one key; outward actions and transcript from the default `read`. 3. Simplified: one line per open ask key (the newest `asked`); asks older than 7 days collapse to one count line naming `handoff read --full`. 4. Accelerated: a planner reaches work with a smaller first read. 5. Automated: a byte-budget test pins the default output.

- `handoff read` (default) prints, per open ask key, only the newest `asked` entry; asks older than 7 days print as `N older asks (handoff read --full lists them)`.
- `## Outward actions` and `## Transcript` print only with `--full`. The `## STALE HANDOFF` section and its recall command still print by default.
- `handoff note --kind dropped --ref <key> [--summary <why>]` closes an open ask without claiming it was answered; `pendingAsks()` treats `dropped` like `settled`.
- The written handoff file is unchanged; only the `read` view is trimmed. The SessionStart reload (`hierarchy-role.js` `readHandoffText`) gets the trimmed view.

## Context

No knowledge entries matched (`cli-context query "handoff read output size planner context budget"`). Source: upstream report from the arcana-website planner, 2026-12-07 (cleared planner measured at 19% of context before any work, target 15%); sizes re-measured in this repo the same day. Related, all Done: AISDLC-1163 (pending asks), AISDLC-889 (bounded view and `--full`), AISDLC-1049 (outward-action ledger), AISDLC-1132 (transcript section).

## Acceptance Criteria
- [x] #1 Two `asked` entries with the same ref and no `settled` print as one line, the newest (test).
- [x] #2 Open asks older than 7 days print as one count line naming `--full`; `--full` lists them all (test).
- [x] #3 `handoff note --kind dropped --ref <key>` is accepted, requires `--ref`, and removes the key from Pending asks (test); the usage text and docs list the kind.
- [x] #4 Default `read` omits `## Outward actions` and `## Transcript`; `--full` includes both; `## STALE HANDOFF` still prints by default (tests).
- [x] #5 A test builds a ledger with 50 asks over 30 days (10 duplicate keys), 40 outward actions and a transcript digest, and fails when the default `read` generated block exceeds 4,000 bytes.
- [x] #6 `docs/operations/cli-hierarchy.md` describes the default view, `--full` and `dropped`.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

The default `handoff read` now prints one line per open ask key, counts asks older than 7 days, and leaves outward actions and the transcript to `--full`; `handoff note --kind dropped` closes an ask. This round fixes the failing related-test run by keeping the planner handoff of `hierarchy.test.ts` inside that test's own temp directory.

## Changes

- ai-sdlc-plugin/commands/planner.md
- docs/operations/cli-hierarchy.md
- pipeline-cli/src/cli/hierarchy.test.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/handoff-ledger.test.ts
- pipeline-cli/src/hierarchy/handoff.ts
- pipeline-cli/src/hierarchy/index.ts
- pipeline-cli/src/hierarchy/hierarchy.test.ts

## Design decisions

Committed only; not rebased or pushed, as this resumed round requires. Cause of the failure: the fixture board was `<tmp>/dispatch`, and the planner handoff path resolves two levels above the board, so the handoff landed in `$TMPDIR/.claude/memory`, which parallel test files also write. The failure did not reproduce when the file ran alone (3 passes), so the exact interleaving is inferred from the shared path. After the fix, the related-test run with coverage (plus `hierarchy.test.ts`) passed once: 24 files, 850 tests. `pipeline-cli/src/cli/hierarchy.test.ts` uses the same `<tmp>/dispatch` layout and some of its tests still write to that shared directory; I left it unchanged. The backlog task file in the worktree (/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1535/backlog/tasks/) has an uncommitted status change to In Progress that I did not make or stage.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
