---
id: AISDLC-1713
title: 'Webhook repair judges a leftover hook by the delivery of its own ping, not by a reread of last_response'
status: In Progress
assignee: []
created_date: '2026-12-24'
labels:
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/hierarchy/webhook-forwarder.ts
  - pipeline-cli/src/hierarchy/webhook-repair.ts
  - pipeline-cli/src/hierarchy/webhook-repair.test.ts
  - docs/operations/cli-hierarchy.md
priority: medium
dispatchable: true
---

## Description

**Gap.** On 2026-12-24 an adopter board on 0.56.0 lost its webhook feed: the forwarder's websocket closed with code 1006 and every restart failed with `HTTP 422 Hook already exists`. The repair did not remove the leftover `cli` hook. The project's planner deleted it by hand, and the feed came back.

**Evidence (that board's `gh-calls.jsonl` and `webhook-health.json`).**
- 01:58:48Z: the repair pinged hook 729091374. 01:58:51Z: it reread the hook and got 200.
- The attempt detail reads "hook 729091374 answered the ping (200), kept". The board's own forwarder was in the 422 loop at that time, so it did not hold the hook.
- The hook list, the ping and the reread each ran twice, about 50 ms apart: two repairs ran at once.
- The hook was deleted by hand at 01:59:00Z, before a second attempt could run.

**Cause.** `deleteStaleCliHooks()` waits 2 seconds after the ping and then reads `last_response` of the hook. That field does not say which delivery it describes. If GitHub has not recorded the ping yet, an old 200 is taken as the answer. AISDLC-1660 named this limit in its design decisions. Whether this 200 was old or belonged to the ping cannot be shown any more, because the hook is gone.

`GET repos/<repo>/hooks/<id>/deliveries` lists each delivery with `event`, `delivered_at` and `status_code`. Checked on 2026-12-24 on the replacement hook: its first ping is listed with 404.

## Context

`cli-context query "webhook forwarder stale hook"` returned no knowledge entries when AISDLC-1660 was filed. Prior work: AISDLC-1516 (orphaned hook recovery) and AISDLC-1660 (ping before judging).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: the repair must remove a hook that no forwarder holds, and must keep one that a forwarder on another machine holds. It stands.
2. Deleted: the judgment on `last_response`.
3. Simplified: one source of truth, the delivery record of the ping that the repair sent.
4. Accelerated: the first attempt settles it, without a person.
5. Automated: nothing new.

## Acceptance Criteria

- [ ] AC-1: after the ping, the repair judges the hook on a `ping` delivery that is newer than the ones listed before its own ping. A test in which `last_response.code` is an old 200 and the new ping delivery is 404 deletes the hook. It fails on the current code.
- [ ] AC-2: a new ping delivery with a 2xx code keeps the hook, and the attempt detail names the delivery time and code.
- [ ] AC-3: when no new ping delivery appears within a fixed, bounded wait, the hook is kept and the detail says that the ping has no recorded result. The next attempt checks again.
- [ ] AC-4: two repairs of one board do not run at the same time. The second one sends no ping and no delete.
- [ ] AC-5: `webhook up` and `webhook down` use the same judgment.
- [ ] AC-6: a failed or unparsable delivery list is reported in the attempt detail, and the hook is kept.
