---
id: AISDLC-1561
title: 'several projects, the project registry and the service as an operating-system job (RFC-0066 phase 3)'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-3
  - control-service
  - hierarchy
  - watchdog
dependencies:
  - AISDLC-1560
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - pipeline-cli/src/hierarchy/watchdog-job.ts
  - pipeline-cli/src/hierarchy/scheduled-restart.ts
  - pipeline-cli/src/hierarchy/up.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/hierarchy/handoff-table.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - docs/operations/cli-hierarchy.md
priority: high
---

## Description

RFC-0066 OQ-2 (DEC-0479, confirmed in DEC-0493): one service per machine, an operating-system job installed by an explicit command, serving every registered project.

**Scope.**

- **Registry.** A file in the user's configuration directory listing registered project roots. Registering is explicit; the service never scans the disk. The service serves every registered project; every call and every event names its project. A registered root that no longer exists is reported as unavailable and does not stop the service.
- **`cli-hierarchy service install|remove|status`.** `install` writes the job (a launchd agent on macOS, modelled on `installWatchdogJob` in `hierarchy/watchdog-job.ts`: plist with mode 0600) and starts it; on a system without launchd it prints the command to schedule, as the existing installers do. The job sets its working directory to the user's home directory and never uses it to find a project. `remove` stops and removes the job and leaves the registry. `status` says whether the job is installed, whether the service answers, its versions and the registered projects.
- **`cli-hierarchy up`** registers the project with the service when the job is installed, and never installs the job. `down` leaves the job and the registration alone.
- `cli-hierarchy service install` finds `@ai-sdlc/control-service` by resolving it and says plainly when it is not installed; `pipeline-cli` gains no hard dependency on it.
- **Watchdog.** `readComponentLiveness` (`hierarchy/handoff-readers.ts`) gains an item for the service, reported only when the job is installed: installed and not answering is a gap. The watchdog never depends on the service (RFC-0064).
- The service runs no tick, sweep or reconcile, and the dispatch module keeps calling the library seams directly.

## Acceptance Criteria

- [ ] #1 With two fixture projects registered, the project list call returns both, each read call returns the named project's data, and an event from one project names that project and uses that project's sequence (integration test).
- [ ] #2 A registered root that is deleted is listed as unavailable; calls for the other project still work (test).
- [ ] #3 `service install` on macOS renders a plist with mode 0600 and a `WorkingDirectory` equal to the home directory (test on the rendered plist); on a platform without launchd it prints the schedule command and writes no job (test).
- [ ] #4 `service remove` removes the job and leaves the registry file (test). `service status` reports installed or not, answering or not, versions and projects (test for each state).
- [ ] #5 `cli-hierarchy up` with the job installed adds the project to the registry; without it, `up` writes no registry entry and installs nothing; `down` changes neither (three tests).
- [ ] #6 With `@ai-sdlc/control-service` not resolvable, `service install` exits non-zero with a message naming the package and writes nothing (test).
- [ ] #7 The watchdog reports a `component-liveness` item for the service when the job is installed and the service does not answer, and no item when the job is not installed (two tests).
- [ ] #8 `docs/operations/cli-hierarchy.md` documents the three subcommands, the registry file and the liveness item.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "2. The local control service" (Projects, Lifecycle), OQ-2, Implementation Plan phase 3.
- **Decisions.** DEC-0479 (one service per machine, explicit install), confirmed by the operator in DEC-0493. RFC-0064: the watchdog stays outside what it watches. AISDLC-1552: a launchd job must set its working directory.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
