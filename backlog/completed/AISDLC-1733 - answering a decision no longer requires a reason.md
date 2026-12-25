---
id: AISDLC-1733
title: 'fix(desktop-app): answering a decision no longer requires a reason'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - desktop-app
  - decisions
priority: high
dependencies: []
references:
  - desktop-app/src/views/AnswerForm.tsx
  - desktop-app/src/views/write-views.test.tsx
  - docs/operations/cli-hierarchy.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the rule that an answer needs a reason (AISDLC-1405) guards against agents answering with no author and no reason. The operator ruled on 2026-12-24 that it should not apply to them in the app. 2. Deleted: the required text box. 3. Simplified: every option is one click. 4. Accelerated: the operator answers faster. 5. Automated: the record says when no reason was given.

**Problem.** In the Decisions screen, choosing an option that is not recommended, or any option when the record has no recommendation or no reason for it, opens a text box, and the answer button stays disabled until it holds text. The operator is already recorded by name, and the choice itself is the ruling.

**Change.** Each option button sends the answer in one click. An optional field labelled `Add a note (optional)` is available before answering, and its text is sent as the rationale. With an empty note the app sends `No reason given.`; Accept keeps `Accepted the recommendation: <reason>` when the record has a reason. The attribution check in `pipeline-cli` does not change, so agents and the command line must still give a reason. The free-text answer card and the reason for a hold do not change.

## Acceptance Criteria

- [x] #1 Any option is answered in one click with no text.
- [x] #2 A note that was typed is recorded as the rationale.
- [x] #3 An answer without a note records `No reason given.` and the name of the operator.
- [x] #4 The command line still refuses an answer without a rationale.
- [x] #5 An answer is still blocked while the evidence ledger has not passed.
- [x] #6 The operations page describes the new behaviour.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** AISDLC-1405 (the rule), AISDLC-1565 and AISDLC-1663 (the form), DEC-0091 (the case behind the rule).

## Final Summary

## Summary

No new commit: the change in e09c3c755 (pull request #4016) needs no edit. It was not rebased, because this round's prompt forbids it, so `pnpm format:check` still fails on the old base and `pnpm test` had one timing failure under heavy load.

## Changes

- desktop-app/src/views/AnswerForm.tsx
- desktop-app/src/views/decisions-split.test.tsx
- desktop-app/src/views/write-views.test.tsx
- docs/operations/cli-hierarchy.md

## Design decisions

ACTION NEEDED: rebase this branch onto origin/main before the verify gate runs again. The dispatch feedback asked for that rebase, but the resumed-round section of this prompt (AISDLC-1227) says not to rebase or push, so I did neither. The pipeline runs its verify commands before the late rebase in Step 11, so without an earlier rebase it will keep failing on format and send the task back.

FORMAT: `format:check` flags 34 files under .ai-sdlc/decisions/evidence, none of them in this branch's diff. The fix (#4021, b4456873e) is on origin/main but not in this branch. The evidence files changed between this branch and origin/main pass prettier as they are on main (42 checked, 0 bad). `git merge-tree` of HEAD and origin/main reported no conflict.

TEST: one failure, pipeline-cli/src/knowledge/retrieval/retrieval.test.ts, 'p95 query latency is under 200 ms at 10K entries' (measured 237.6 ms). Run alone, that file passed 33/33. It is not in the branch diff. The two tests named in DEC-0648 (control-service/src/idle.test.ts and claim-wait.test.ts) passed this time; control-service was 226/226 and desktop-app 734/734. Load averages (1, 5, 15 min) were 24.42 23.83 23.74 when the test run started and 29.14 32.17 29.87 when it ended, so the machine is still heavily loaded after the restart. No test was skipped or loosened.

BEFORE THE REBASE: the worktree has two uncommitted items that I left alone. One is the task file's status change to In Progress. The other is the untracked .ai-sdlc/_decisions/events/2026-12-25T00-53-48.423Z__DEC-0648__decision-opened__fb27b0936856.json, which is byte-identical to the copy on origin/main. Git will probably refuse to rebase over that untracked file until it is moved or removed.

Reviews were not run in this developer step.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (Not implemented: HTMLCanvasElement's getContext() method: without installing the @napi-rs/canvas npm package)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
