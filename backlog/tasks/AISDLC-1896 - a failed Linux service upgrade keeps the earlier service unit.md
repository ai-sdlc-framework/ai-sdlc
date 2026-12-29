---
id: AISDLC-1896
title: 'A failed Linux service upgrade keeps the earlier service unit'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/hierarchy/control-service-systemd.ts
  - pipeline-cli/src/hierarchy/control-service-systemd.test.ts
  - pipeline-cli/src/hierarchy/control-service-job.ts
  - pipeline-cli/src/hierarchy/control-service-job.test.ts
  - docs/operations/cli-hierarchy.md
priority: medium
dispatchable: true
---

## Description

**Gap.** PR #4409 (AISDLC-1850, merged as `8e5762d88`) landed with minor review findings left open. Three of them are defects a user can hit.

1. **A failed upgrade deletes a working service.** `installSystemdJob()` overwrites an existing unit. When `daemon-reload`, `enable` or `restart` then fails, its catch block runs `disable --now` and deletes the unit file. The earlier unit body was read into `existing` but is never restored, so a temporary failure leaves the user with no service.
2. **`remove` picks systemd by file, not by platform.** `removeControlServiceJob()` takes the systemd branch whenever the unit file exists. On a Mac whose `~/.config/systemd/user` is shared with a Linux machine, it calls `systemctl`, throws, and never unloads the launchd job.
3. **The install text is out of date.** `docs/operations/cli-hierarchy.md` still says that without launchd `install` writes no job.

Found by reading the merged code and the review record `.ai-sdlc/reviews/aisdlc-1850.jsonl`; not reproduced on a Linux machine.

## Context

`cli-context query "control service install job upgrade launchd systemd"` returned no knowledge entries. Prior work: AISDLC-1850 (Linux), AISDLC-1849 (Windows).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: cleaning up after a failed install is right only when there was nothing before it. With an earlier unit, the clean state is that unit.
2. Deleted: the unconditional removal of the unit in the catch block.
3. Simplified: `existing`, which the function already reads, is written back; no backup file and no new state.
4. Accelerated: a failed upgrade needs no second install by hand.
5. Automated: nothing new.

## Acceptance Criteria

- [ ] AC-1: when a unit exists and `daemon-reload`, `enable` or `restart` fails during `install`, the unit file holds its earlier body afterwards, and `daemon-reload`, `enable` and `restart` are attempted for it. A test covers each of the three failures and fails on the current code.
- [ ] AC-2: in that case the error says the upgrade failed and whether the earlier service was started again; it does not say the job is NOT installed.
- [ ] AC-3: a failed first install still leaves no unit file and still says the job is NOT installed.
- [ ] AC-4: `remove` uses `systemctl` only on Linux. A test with platform `darwin` and a unit file present unloads and deletes the launchd job and calls no `systemctl`.
- [ ] AC-5: `docs/operations/cli-hierarchy.md` describes what `install` does on Linux with and without a systemd user manager.
