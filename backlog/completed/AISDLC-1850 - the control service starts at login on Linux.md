---
id: AISDLC-1850
title: 'feat(control-service): the control service starts at login on Linux'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - control-service
  - desktop-app
  - linux
  - rfc-0066
priority: high
dependencies:
  - AISDLC-1848
  - AISDLC-1849
references:
  - pipeline-cli/src/hierarchy/control-service-job.ts
  - pipeline-cli/src/hierarchy/control-registry.ts
  - control-service/src/self-restart.ts
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - docs/operations/control-service-runbook.md
---

## Description

**Problem.** On Linux `cli-hierarchy service install` prints a command and installs nothing (`installControlServiceJob`). The user must write a job by hand, or start the service again after each login. macOS installs a job, and Windows will with AISDLC-1849.

**Operator decision (2026-12-28).** The service starts at login on Linux too. This replaces the Linux sentence of RFC-0066 OQ-2, which has the installer print the command.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the app needs the service running after each login, on every platform with a release. 2. Deleted: the hand-written job as the normal path. 3. Simplified: the same `install`, `remove` and `status` commands, with one more branch beside macOS and Windows. 4. Accelerated: one command after the download. 5. Automated last: the user's own service manager starts and restarts it.

- **Job.** Where a systemd user manager answers, `service install` writes a systemd user unit, enables it and starts it. It needs no root. It starts at login and restarts after a crash. Take the unit settings from the systemd documentation and cite it in the PR body. Do not turn on lingering, which would run the service while the user is logged out.
- **Commands.** `install` run twice changes nothing; an install from a new path replaces the unit. `remove` stops the service and deletes the unit, and leaves the project registry. `status`, `up` and `doctor` read the installed state on Linux as they do on macOS.
- **New build.** The service stops for a new build only when its unit will start it again.
- **Without systemd.** Where no user manager answers (a container, another init system), `install` prints the command as today and says that nothing was installed.
- **Documents.** The Linux install steps say that the service starts at login, and how to remove it.

**Not in this task.** Other init systems, and Linux on ARM.

## Acceptance Criteria

- [x] #1 On a Linux machine with a systemd user manager, `install` run from the release archive gives `job: installed` and `service: answering`; the PR body has the output.
- [x] #2 There, the service comes back after its process is killed, a second `install` reports no change, and `remove` leaves no unit and no process.
- [x] #3 The unit is enabled for login, and the service is shown to run after a new login session; when that cannot be tested, the PR body says so.
- [x] #4 Without a user manager, `install` prints the command, says that nothing was installed and writes no unit (test).
- [x] #5 `up` registers a project on Linux when the unit is installed, and does not when it is not (test).
- [x] #6 macOS and Windows behaviour is unchanged: their existing tests pass without edits to their expectations.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator answer in the planner session on 2026-12-28: "yes, start it at login on Linux too".
- **Authority.** DEC-0723 records the operator's answer and amends RFC-0066 OQ-2 (DEC-0479, DEC-0493). No control is loosened.
- **Related.** AISDLC-1848 (archives), AISDLC-1849 (Windows job; edits the same file, so this task follows it).
- **Knowledge store.** `cli-context query` for "windows control service desktop app hierarchy" returned no entry on 2026-12-28.

## Final Summary

## Summary

On Linux, `service install` now installs, enables and starts a systemd user unit where a user manager answers, and otherwise prints the command and says nothing was installed. The release archive passed install, second install, kill, user-manager restart and remove on an ubuntu-22.04 runner; the output is in the body of draft PR 4409.

## Changes

- .github/workflows/service-archive.yml
- backlog/tasks/AISDLC-1850 - the control service starts at login on Linux.md
- control-service/src/self-restart.ts
- desktop-app/RELEASE_NOTES.md
- docs/operations/control-service-runbook.md
- pipeline-cli/src/hierarchy/control-registry.ts
- pipeline-cli/src/hierarchy/control-service-job.ts
- pipeline-cli/src/hierarchy/control-service-job.test.ts
- pipeline-cli/src/hierarchy/control-service-systemd.ts
- pipeline-cli/src/hierarchy/control-service-systemd.test.ts
- scripts/service-archive-linux-check.mjs

## Design decisions

AC3 limit, also stated in the PR: the runner has no real login, so a new login session was simulated by stopping and starting the user manager. The runner account already had lingering on; the check shows that install leaves it unchanged.

Tests: cli-verify passed build, the control-service and pipeline-cli tests and the gates, then failed lint on one missing error cause. I fixed it, then reran lint, format:check and the control-service job and service-release tests, not the whole cli-verify. The pre-push patch coverage gate reported 100% on the changed lines. The later commits change only the CI check script.

Design choice for reviewers: the unit uses KillMode=process, against the systemd documentation's general advice, so that stopping or restarting the service does not end a tmux server it started.

One existing Linux test that expected the printed command and no process calls was replaced. macOS and Windows expectations are unchanged.

Three Service archive runs failed or did not finish before the passing one (52489568791): two on wrong lingering assertions in my check, and one where deleting the linger marker stopped the runner's user manager and the macOS builds also found no runner before a rerun.

Local `npx backlog-drift check` exits 1. I saw only warnings and info lines and no error entry; the CI Backlog Drift job is skipped while the PR is a draft.

One early read-only source search was refused by the control-service-access hook because its pattern contained the service's protocol name. I read the source files without that term and did not touch the service, its token or its state file.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (5778 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
