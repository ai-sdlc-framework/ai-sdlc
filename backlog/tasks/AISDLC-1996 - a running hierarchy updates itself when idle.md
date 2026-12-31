---
id: AISDLC-1996
title: 'feat(hierarchy): a running hierarchy updates to a new plugin release and restarts between tasks'
status: To Do
assignee: []
created_date: '2026-12-31'
labels:
  - hierarchy
  - plugin
  - watchdog
priority: high
dependencies:
  - AISDLC-1995
references:
  - pipeline-cli/src/hierarchy/watchdog-job.ts
  - pipeline-cli/src/hierarchy/hold.ts
  - pipeline-cli/src/hierarchy/restart.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** A hierarchy that stays up never takes a new release, because sessions load the plugin only when they start. The operator asked that a project updates and restarts by itself the next time its executors are idle, and that a busy project gets a hold, the update and then the release of the hold.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator named the planner as the one that holds, updates and releases. The need is that this happens safely; a model turn adds nothing to it and costs tokens, so code does it. 2. Deleted: the planner turn and any new scheduled job. 3. Simplified: the watchdog job, `hold`, `restart --all --include-planner` and the module of AISDLC-1995 are reused. 4. Accelerated: with nothing in flight the update starts at once. 5. Automated last: this is the automation.

- The check runs in the watchdog job, which is plain code outside every session. It starts a separate detached process for the update, so a watchdog run stays short. It acts unless the project opted out with `hierarchy.autoUpdate: false`, and reads the setting with the rules of AISDLC-1995 (on when absent; no update when the file or the value is invalid).
- An update is due when the marketplace offers a newer version than the project's install, or when a running session is older than that install (another project may have updated a shared user install).
- **Order.** (1) Install and prove the new version while the old sessions still run; if that fails, stop here. (2) Set a hold with `by: auto-update` and a reason that names both versions. (3) Wait until nothing is in flight; with nothing in flight this takes no time. (4) Restart dispatch, the reconcile scheduler and the webhook receiver, reload the watchdog job, and restart the planner last. (5) Check that the dispatch module loaded and that its version is the new one. (6) Release the hold.
- **Holds.** A hold of the planner, the operator or a canary is never replaced or lifted. The update runs under it and leaves it in place. A budget hold may be replaced, because the pacer sets it again at its next sample. Only a hold with `by: auto-update` is released.
- No executor is stopped while it holds a task. When tasks are still in flight after 3 hours, the hold is released and the update is tried again when nothing is in flight, without a new hold for 24 hours.
- A planner that the restart rules refuse (busy, a question open to the operator, a handoff that is not proven) keeps running and is tried again later. The hold does not wait for it.
- The state of the update is a file on the board with the step and its time, so an update that was cut off is continued or ended by a later run and never leaves its hold behind.
- When a step fails, the hold is released, one notice that needs action goes to the planner, and the same version is not tried again for 24 hours. A successful update is one line of information (`needsAction: false`) and is shown by `status`.
- Two updates never run at once for one install (a lock per machine).

## Acceptance Criteria

- [ ] #1 With nothing in flight and a newer version, the update, the restart and the release of the hold happen with no model call by the update itself (test on the order of steps).
- [ ] #2 With a task in flight, no new task is claimed, the running task ends normally, and only then are sessions restarted (test).
- [ ] #3 A hold of the operator, the planner or a canary is still there, unchanged, after the update (test).
- [ ] #4 A new version that fails its proof stops no session and sets no hold (test).
- [ ] #5 A run cut off after each step is finished or ended by a later run, and no hold with `by: auto-update` is left (test per step).
- [ ] #6 After 3 hours with a task in flight the hold is released, and no second hold is set within 24 hours (test).
- [ ] #7 A session older than the project's install is restarted although no newer release exists (test).
- [ ] #8 A refused planner restart does not keep the hold, and the planner is tried again (test).
- [ ] #9 After the update the watchdog job, the scheduler and the webhook receiver run the new version (test).
- [ ] #10 A failed restart gives exactly one planner notice, and the version is not tried again for 24 hours (test).
- [ ] #11 With `autoUpdate: false`, or an invalid file or value, nothing is checked or changed; with the setting absent the update runs (test).
- [ ] #12 `docs/operations/cli-hierarchy.md` ("Restarting after a plugin upgrade") describes the behaviour and how to turn it off.
- [ ] #13 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- Operator request, 2026-12-31. The operator also asked that idle sessions use as few tokens as possible, so the planner is not woken to run the update.
- DEC-0076: a plugin update and restart happen at an idle boundary.
- Related: AISDLC-1520 and AISDLC-1521 (`restart --all` waits for dispatch and proves the handoff), AISDLC-1969 (information does not wake the planner).
