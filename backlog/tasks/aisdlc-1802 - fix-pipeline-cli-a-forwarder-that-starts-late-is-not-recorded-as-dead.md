---
id: AISDLC-1802
title: 'fix(pipeline-cli): a webhook forwarder that starts late is not recorded as dead'
status: To Do
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - hierarchy
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/webhook.ts
  - pipeline-cli/src/hierarchy/webhook-forwarder.ts
  - pipeline-cli/src/hierarchy/webhook-repair.ts
  - pipeline-cli/src/hierarchy/webhook-repair.test.ts
---

## Description

**Problem.** `cli-hierarchy webhook up --feed gh-forward` can leave a running forwarder recorded as dead, and self-repair never corrects it. Seen on two boards on 2026-12-26.

1. `installForwarder` bootstraps the launchd job, pauses briefly, and throws `ForwarderPersistError` when the job is not running yet. launchd can start it later (about a minute on one board).
2. `webhook up` catches the error and records `{"kind":"gh-forward"}` with no `agent`. The `webhook serve` start path does the same.
3. `forwarderSignal` reads a recorded feed with no pid and no agent as `dead`. Health stays `degraded` and its decision stays open while events arrive.
4. `eligible` in `webhook-repair.ts` finds the adoptable agent, then returns false because the feed is `gh-forward` and not `none`. `docs/operations/cli-hierarchy.md` says a `gh-forward` record with no `agent` is repaired too.

A second `webhook up`, run once the job was running, recorded the label on both boards and health read `healthy`.

**Related defect in the same function.** `failingLog` looks for `Hook already exists` in the last 5 log lines. `gh` prints about 20 lines of usage text after that error, so the check misses it. `forwarderLogFailing` already reads 200 lines and compares with the last successful start.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the record names the agent this board owns; whether it runs is read from launchd each time, so a slow start is no reason to drop the label. 2. Deleted: the record without a label after a successful bootstrap, and the 5-line log check. 3. Simplified: one log check, `forwarderLogFailing`. 4. Accelerated: health recovers by itself when the job starts. 5. Automated: nothing new; the existing repair covers records already written without a label.

- When bootstrap succeeded and only the running check failed, record the feed with its agent label, in `webhook up` and in the `webhook serve` start path. The command still exits non-zero and prints the log tail.
- `eligible` accepts a `gh-forward` feed with no `agent` when this board's own plist exists.
- When the adopted job is already running, record the label and do not restart it.
- Replace `failingLog` with `forwarderLogFailing`.

A longer pause is not the fix: the delay is launchd's and has no fixed limit.

## Acceptance Criteria

- [ ] #1 Bootstrap succeeds and the job is not running after the pause: `webhook up` exits non-zero and `webhook.json` holds the agent label (test); the `webhook serve` start path records the same (test).
- [ ] #2 When that job runs later and events arrive, health reads `healthy` with no second command (test).
- [ ] #3 A `gh-forward` record with no `agent`, with this board's plist present, is eligible for repair; the repair records the label (test).
- [ ] #4 The repair of such a record sends no `kickstart` when the job is already running (test).
- [ ] #5 A log whose `Hook already exists` line is followed by the `gh` usage text counts as failing in the adopt path (test).
- [ ] #6 A `tunnel` feed, a board without its own plist, and a platform without launchd are still untouched (test).
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Reported by another project's planner session on 2026-12-26 and confirmed on this repository's board the same day (DEC-0695). `cli-context query "webhook forwarder"` returned no knowledge entries.
- **Related.** AISDLC-1285, AISDLC-1299, AISDLC-1516, AISDLC-1660, AISDLC-1713.
- **Control.** The rules for deleting a hook and the limit of 3 repairs in 60 minutes are unchanged.
