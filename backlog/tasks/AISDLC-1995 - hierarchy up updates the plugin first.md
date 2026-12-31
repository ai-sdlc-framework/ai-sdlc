---
id: AISDLC-1995
title: 'feat(hierarchy): `cli-hierarchy up` updates the plugin before it starts sessions'
status: To Do
assignee: []
created_date: '2026-12-31'
labels:
  - hierarchy
  - plugin
priority: high
dependencies: []
references:
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/hierarchy/pr-lifecycle-config.ts
  - pipeline-cli/src/hierarchy/disk-report.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** Sessions load the plugin once, when they start, and nothing updates it. A person has to run the update in each project. On 2026-12-31 three projects still ran 0.57.0 and 0.58.0 while 0.60.0 was released. The old versions wake an idle planner for every routine notice (11 to 30 model calls an hour), which 0.60.0 already fixes (AISDLC-1969). The operator asked for automatic updates.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a project must run the newest release without a person remembering it. That holds, because fixes reach a project only through an update. 2. Deleted: the manual update before `up`. 3. Simplified: the `claude plugin` commands do the update; no download or install code of our own. 4. Accelerated: the update runs before any session exists, so nothing has to be stopped. 5. Automated last: updates of a running hierarchy are AISDLC-1996, on the same module.

- A new setting `hierarchy.autoUpdate` in `.ai-sdlc/pr-lifecycle.yaml`, beside `scheduledRestart`. It is on when absent (operator, 2026-12-31); a project opts out with `autoUpdate: false`. When the file cannot be parsed or the value is not a boolean, no update runs and one warning names the problem, so a typing error never overrides an opt-out.
- One module answers which install applies to a project (the project or local install whose path is the project, else the user install), its version, and the newest version its marketplace offers. It refreshes the marketplace with `claude plugin marketplace update <name>` at most once an hour per machine and works for a folder marketplace and a GitHub marketplace.
- Unless the project opted out, and with a newer version offered, `up` runs `claude plugin update <plugin> --scope <scope>` in the project folder before it starts a session, a job or the webhook receiver. The new version must then prove that it works: its runtime dependencies are installed and its `cli-hierarchy --version` exits 0.
- When any step fails, `up` prints one warning with the reason and starts with a version that passes the same proof. If none does, it exits non-zero and names the command to run. It never answers a confirmation that a marketplace command asks for.
- Sessions, the watchdog job and the webhook receiver that `up` starts all run the updated version.
- An update prints one line with the old version, the new version and the setting that turns updates off.
- With `autoUpdate: false`, `up` prints one line when a newer version exists.

## Acceptance Criteria

- [ ] #1 With `autoUpdate: false`, `up` runs no update command and prints one line when a newer version exists; with an unreadable file or a value that is not a boolean it runs no update command and prints one warning (test).
- [ ] #2 With the setting absent or `true` and a newer version, `up` updates the install of the right scope before the first session starts (test on the order of calls).
- [ ] #3 A project install is chosen over the user install, and an install of another project is never touched (test).
- [ ] #4 A failed update, or a new version that fails its proof, gives one warning, and the sessions start on a version that passed the proof (test).
- [ ] #5 No network or an unreadable marketplace does not stop `up` (test).
- [ ] #6 After an update the watchdog job and the webhook receiver point to the new version's CLI (test).
- [ ] #7 `docs/operations/cli-hierarchy.md` describes the setting, that it is on by default, that an update installs code which runs with the permissions of the sessions, and how to opt out.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- Operator request, 2026-12-31: projects update by themselves when a new version is released. The operator then chose opt-out instead of opt-in as the default.
- DEC-0076 and DEC-0045: earlier updates were done by hand at an idle boundary.
- Related: AISDLC-1709 (a restarted session runs the CLI of its own plugin version), AISDLC-1891 (which install belongs to a project).
