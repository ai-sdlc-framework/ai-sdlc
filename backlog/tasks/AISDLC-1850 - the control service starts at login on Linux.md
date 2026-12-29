---
id: AISDLC-1850
title: 'feat(control-service): the control service starts at login on Linux'
status: In Progress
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

- [ ] #1 On a Linux machine with a systemd user manager, `install` run from the release archive gives `job: installed` and `service: answering`; the PR body has the output.
- [ ] #2 There, the service comes back after its process is killed, a second `install` reports no change, and `remove` leaves no unit and no process.
- [ ] #3 The unit is enabled for login, and the service is shown to run after a new login session; when that cannot be tested, the PR body says so.
- [ ] #4 Without a user manager, `install` prints the command, says that nothing was installed and writes no unit (test).
- [ ] #5 `up` registers a project on Linux when the unit is installed, and does not when it is not (test).
- [ ] #6 macOS and Windows behaviour is unchanged: their existing tests pass without edits to their expectations.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator answer in the planner session on 2026-12-28: "yes, start it at login on Linux too".
- **Authority.** DEC-0723 records the operator's answer and amends RFC-0066 OQ-2 (DEC-0479, DEC-0493). No control is loosened.
- **Related.** AISDLC-1848 (archives), AISDLC-1849 (Windows job; edits the same file, so this task follows it).
- **Knowledge store.** `cli-context query` for "windows control service desktop app hierarchy" returned no entry on 2026-12-28.
