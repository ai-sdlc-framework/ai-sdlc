---
id: AISDLC-1762
title: 'fix(pipeline-cli): a slow health probe opens no webhook outage, and recovery closes any open record'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - dispatch
  - webhook
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/webhook.ts
  - pipeline-cli/src/hierarchy/webhook-health.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** DEC-0660 reported on 2026-12-25 at 19:28:30Z that the webhook was down (`port 8765 does not answer /health as a receiver`). It was not: the receiver process had run without a restart since about 15:39Z, and the last event had arrived 2 minutes and 50 seconds earlier. The record then stayed open after health read `healthy`, its 30-minute timebox lapsed, and it was sent to the planner as a design decision.

**Fault 1, the probe.** `defaultProbeIdentity` starts a new `node` process and gives the request 1000 ms (1500 ms in all). A timeout, a refused connection and a wrong answer all return `undefined`, which reads as "no receiver". Load was about 27 to 31 on 12 cores around that time, so a late answer is the likely cause. The probe keeps no error, so this is inferred, not logged.

**Fault 2, the close.** In `runWebhookHealthTick` the decision is opened, and the decision log is persisted, before `writeState` runs. On that day `webhook-health.json` was not written during the episode: it kept `healthy` from 03:21Z. On the next healthy pass `h.class === state.class` returns before `closeEpisode`, so the open record is never withdrawn. That the pass was cut off between the two writes is inferred from the file's time; the early return is in the code.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: an outage record is for a receiver that is gone, not for a slow machine. 2. Deleted: nothing is added to the decision options, and no load threshold is introduced. 3. Simplified: the open records in the catalog decide whether there is something to close, not only a second copy in a file. 4. Accelerated: a false record no longer waits for a person. 5. Automated: recovery closes the record itself, as it already does when the state file is right.

- **Tell a timeout from a refusal.** The probe reports `refused`, `timeout` or `wrong answer`. A timeout while the recorded receiver process is alive is `unverified`, which already neither opens nor closes an episode. A refused connection, a dead process or another board's answer stays `down`, as today.
- **A receiver that hangs is still reported.** If timeouts continue for 10 minutes and no event arrives in that time, the class is `down`.
- **Write the state first.** Save the episode start before the decision is opened, and the decision id after it.
- **Close from the catalog.** On a healthy pass, withdraw every open `webhook-health` record whose episode started before the last received event, also when the state file already says `healthy`. Do not read the whole catalog on each pass when a cheaper check shows that no such record is open.

## Acceptance Criteria

- [x] #1 A probe timeout with a live receiver process opens no decision (test).
- [x] #2 A refused connection, a dead process and another board's answer are each still reported as `down` (tests).
- [x] #3 Timeouts for 10 minutes without a received event are reported as `down` (test with a fake clock).
- [x] #4 A pass that stops after the decision is opened and before the final state write leaves a state from which the next healthy pass withdraws the record (test).
- [x] #5 With the state file at `healthy` and an open `webhook-health` record, a healthy pass with a later event withdraws the record once; without a later event it stays open (tests).
- [x] #6 `docs/operations/cli-hierarchy.md` describes the three probe results and when a record closes.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decisions.** DEC-0660 is the false record; it is withdrawn separately.
- **Related.** AISDLC-1157, AISDLC-1167, AISDLC-1345 (`unverified`), AISDLC-1516, AISDLC-1654 (a recovered record is withdrawn by the framework).
- **Knowledge store.** `cli-context query "webhook health probe timeout under load"` returned no entries on 2026-12-25.

## Final Summary

## Summary

A slow /health probe now reads as unverified instead of down, and becomes down only after 10 minutes of timeouts with no received event. The episode start is saved before the decision is opened, and a healthy pass withdraws leftover webhook-health records even when the state file already says healthy.

## Changes

- pipeline-cli/src/hierarchy/webhook.ts
- pipeline-cli/src/hierarchy/webhook-health.ts
- pipeline-cli/src/hierarchy/types.ts
- pipeline-cli/src/hierarchy/webhook-health.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

The PR is a draft. The pre-push patch-coverage gate passed at 100%. Two choices go beyond the task text and are listed in the PR body: `webhookStatus` treats a receiver that has timed out for under 10 minutes as running, so `webhook up` does not start a second one; a gap of more than 10 minutes between probes restarts the timeout count. The TCP port probe now reports a timeout too, since it had the same fault. The task file /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1762/backlog/tasks/AISDLC-1762 - a slow health probe does not open a webhook outage and recovery always closes one.md has an uncommitted status change (To Do to In Progress) that was there when I started; I left it out of the commit for the orchestrator to finalize.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (6226 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
