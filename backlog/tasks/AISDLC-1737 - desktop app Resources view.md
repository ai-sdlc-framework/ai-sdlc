---
id: AISDLC-1737
title: 'feat(desktop-app): Resources view with live use, history and limits'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - desktop-app
  - observability
priority: high
dependencies:
  - AISDLC-1736
references:
  - desktop-app/src/menu.ts
  - desktop-app/src/views/index.tsx
  - desktop-app/src/views/ControlViews.tsx
  - desktop-app/src/views/use-view.tsx
  - desktop-app/src/design/components
  - docs/operations/control-service-runbook.md
---

## Description
**Five-step review (requirements first).** 1. Requirement questioned: the operator wants to see, as in `top`, what the machine is doing, but for ai-sdlc: which project, session and task uses what, and which limit is holding work. 2. Deleted: no controls that change a limit or stop a process in this version. 3. Simplified: one screen in the pattern of the Sessions view. 4. Accelerated: the cause of a hold is visible without a command. 5. Automated: the screen refreshes itself.

**Change.** A new `Resources` entry in the menu, for the whole machine, with three parts:

1. **Now.** CPU and load against cores, memory, swap, disk free, process count and launches per second. Each shows its limit where one exists, and a plain sentence says when work is held and why, for example `New tasks are waiting: load is 45 and the limit is 12`.
2. **Who is using it.** A table like `top`, refreshed every 10 seconds: one row for each project, opening to its sessions, tasks and background jobs, with CPU, memory and processes. It sorts by any column. `Everything else on this Mac` (or `this computer`) is a row, so the total is honest.
3. **History and limits.** Charts for one hour, 24 hours and 14 days, with a line at the limit and a visible gap where samples are missing. Below them, the table of configured limits with current use and where each is set.

When the service is not running, the screen says so and gives the command that starts it. It never shows old numbers as live: a sample over 30 seconds old is marked with its age. Refresh stops while the window is hidden; the service goes on logging.

## Acceptance Criteria

- [ ] #1 The view shows every value listed under Now, with its limit, and updates every 10 seconds.
- [ ] #2 Rows open from project to session and task, sort by each column, and add up to the host total.
- [ ] #3 A held queue shows the limit that holds it in one sentence.
- [ ] #4 Charts cover one hour, 24 hours and 14 days, draw the limit line, and show a gap for missing samples.
- [ ] #5 The limits table shows value, current use, default and source for every row of `resources.limits`.
- [ ] #6 Stale samples and a stopped service are stated on the screen; tests cover both.
- [ ] #7 The view works with a keyboard and a screen reader, does not rely on color alone, and passes the design checks of `desktop-app`.
- [ ] #8 The PR has screenshots in light and dark with real data.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "I want a system resource monitoring enabled for the desktop application, that includes all resources. disk, memory, cpu, what limits we have configured and continous monitoring and logging of resources kind of like what top-c does but what specifically applies to ai-sdlc".
- **Incident, 2026-12-24.** The host panicked at 19:52 after 33 days up. From 18:02:06 every newly started process was refused the directory service, so launchd jobs (the watchdog included) failed for two hours while running processes went on. The suspected cause, not proven, is the 32-bit process version counter passing 2^31. With no executor running, the host still started about 260 processes per second. Nothing recorded load, memory or launch rate, so the cause could only be inferred.
- **Knowledge store.** `cli-context query "resource limits load headroom desktop app monitoring"` returned no entries on 2026-12-25.
- **Records.** AISDLC-1735 (samples), AISDLC-1736 (calls), RFC-0066 section 3 (the menu), AISDLC-1631 (Sessions view), AISDLC-1680 (design detector).
