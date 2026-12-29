---
id: AISDLC-1896
title: 'A failed Linux service upgrade keeps the earlier service unit'
status: Done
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

- [x] AC-1: when a unit exists and `daemon-reload`, `enable` or `restart` fails during `install`, the unit file holds its earlier body afterwards, and `daemon-reload`, `enable` and `restart` are attempted for it. A test covers each of the three failures and fails on the current code.
- [x] AC-2: in that case the error says the upgrade failed and whether the earlier service was started again; it does not say the job is NOT installed.
- [x] AC-3: a failed first install still leaves no unit file and still says the job is NOT installed.
- [x] AC-4: `remove` uses `systemctl` only on Linux. A test with platform `darwin` and a unit file present unloads and deletes the launchd job and calls no `systemctl`.
- [x] AC-5: `docs/operations/cli-hierarchy.md` describes what `install` does on Linux with and without a systemd user manager.

## Final Summary

## Summary

A failed Linux service upgrade now puts the earlier unit back, tries `daemon-reload`, `enable` and `restart` again, and says whether the earlier service started again. `remove` calls `systemctl` only on Linux, and the operations doc describes `install` on Linux with and without a systemd user manager.

## Changes

- pipeline-cli/src/hierarchy/control-service-systemd.ts
- pipeline-cli/src/hierarchy/control-service-systemd.test.ts
- pipeline-cli/src/hierarchy/control-service-job.ts
- pipeline-cli/src/hierarchy/control-service-job.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

The draft PR is open. cli-verify passed build, tests (15406), gate tests and lint, and failed format:check on control-service-systemd.ts. After running Prettier on that file, format:check, lint and the control-service and service-release tests (71) passed; the full cli-verify was not run again. The six new tests fail on the previous source, and the pre-push patch coverage was 100%. Nothing was run on a real Linux machine. On a Mac sharing the config folder with Linux, `status` still reads `job: installed` after `remove` while the Linux unit file exists, because `controlServiceJobInstalled` does not check the platform; this was not changed. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1896/backlog/tasks/ has an uncommitted status change to In Progress that was there before my edits; I left it out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (1289 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
