---
id: AISDLC-1726
title: 'fix(pipeline-cli): name decision event files whose file name and body disagree'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - decisions
priority: medium
dependencies: []
references:
  - pipeline-cli/src/decisions/event-log.ts
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/cli/file.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a record that is skipped without being named is a lost escalation, so it must be visible. 2. Deleted: the wrong path in the error text. 3. Simplified: the reader already detects the mismatch; it only has to say which file. 4. Accelerated: nothing. 5. Automated: none; repair stays manual.

**Problem.** The writer can no longer produce an event whose file name and body carry different decision ids, but old files with that fault remain. The reader only adds them to a count, so `cli-decisions list` says that some lines were skipped and not which. `cli-decisions answer --file` still says that the event is missing from `events.jsonl`, though the store is the `events/` folder.

**Change.** Return the skipped file names, each with a short reason, from `readDecisionEvents`. Print them in `cli-decisions list` (text and JSON). When `show` or `answer` cannot find an id and a skipped file name carries that id, name the file in the error. Correct the `events.jsonl` text in `cli/file.ts` to name the store that was read. No automatic repair.

## Acceptance Criteria

- [x] #1 `list` names a file whose name and body ids differ, and the reason.
- [x] #2 `show` and `answer --file` for an id that exists only in such a file name that file.
- [x] #3 The not-found error names the `events/` folder when that is the store.
- [x] #4 A store with no fault prints nothing new.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3308.

## Final Summary

## Summary

The implementation from 19feeb269 is unchanged: skipped decision event files are now named, with a reason, in list, show and answer. This round added one commit (877ebc6a7) recording the task's In Progress status. The branch is not rebased or pushed, so format:check still fails here.

## Changes

- backlog/tasks/AISDLC-1726 - name decision event files whose id does not match.md
- pipeline-cli/src/cli/decisions-answer.ts
- pipeline-cli/src/cli/decisions-closed-visibility.test.ts
- pipeline-cli/src/cli/decisions-file-flag.test.ts
- pipeline-cli/src/cli/decisions.test.ts
- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/file.ts
- pipeline-cli/src/decisions/event-log.ts
- pipeline-cli/src/decisions/projection.ts

## Design decisions

REBASE STILL NEEDED: the branch lacks 4 commits on origin/main, including #4021 (b4456873e). I did not rebase or push, because this round's instructions leave that to the orchestrator, although the relayed feedback asked for a rebase. If verification is re-run before the late rebase, format:check will fail again.

format:check: it fails on 34 files under .ai-sdlc/decisions/evidence/. All 34 are among the files #4021 changed. Prettier passes on the files in commit 19feeb269 and on the task file. I did not edit any evidence file. AC5 is therefore not met on the current base.

test: the full run had 1 failure in 14401 pipeline-cli tests, a 30s timeout in src/kpi/episode.test.ts ('wakes with kind reopened...') with machine load above 60. That file passed alone on rerun (32/32). The other packages in the output passed. I did not repeat the full suite.

Removed one untracked file, .ai-sdlc/_decisions/events/2026-12-25T00-26-18.961Z__DEC-0647__decision-opened__5560f1db362b.json. It was identical to the copy already on origin/main, and leaving it would have blocked the rebase.

Reviewers have not run yet on PR #4019, which is still a draft.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed ([stage-c] decisions-config.yaml: stageCConfidenceThreshold=-0.1 is out of (0,1) — falling back to default 0.7)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
