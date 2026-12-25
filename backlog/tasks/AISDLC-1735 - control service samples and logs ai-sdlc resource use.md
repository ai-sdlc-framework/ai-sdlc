---
id: AISDLC-1735
title: 'feat(control-service): sample and log the resources ai-sdlc uses'
status: To Do
assignee: []
created_date: '2026-12-25'
labels:
  - control-service
  - observability
priority: high
dependencies: []
references:
  - control-service/src/server.ts
  - control-service/src/main.ts
  - reference/src/log/file-log.ts
  - pipeline-cli/src/hierarchy/preflight.ts
  - pipeline-cli/src/hierarchy/types.ts
  - pipeline-cli/src/hierarchy/disk-report.ts
  - docs/operations/control-service-runbook.md
---

## Description
**Five-step review (requirements first).** 1. Requirement questioned: load and memory are read only at the moment a slot is computed, and disk once an hour with no history, so nobody can see what used the machine or explain a crash afterwards. 2. Deleted: no new daemon, database or launchd job. 3. Simplified: one sampler per machine, in the control service, which already runs for a long time and serves every project. 4. Accelerated: one process listing per sample. 5. Automated: every sample is logged with no action by anyone.

**Why the control service.** During the incident below, jobs that start a new process every 30 seconds stopped, and processes that were already running went on. A sampler must be of the second kind.

**Change.**

1. Every 10 seconds the control service takes one sample, whether or not an app is connected:
   - host: load averages, core count, CPU busy share, memory total and available, swap used, free space on the volume of each project, process count, uptime;
   - process launches per second, from the difference of the process id counter between two samples (allow for wrap-around; on Linux read the `processes` line of `/proc/stat`), and an estimated total since the last restart, marked as an estimate;
   - for each ai-sdlc group: CPU share, resident memory and process count.
2. Groups come from process ancestry. Roots are the roster pids of every registered project (planner, dispatch, executors with their `taskId`), the reconcile scheduler, watchdog, webhook, the control service itself and the desktop app. A process whose parent has gone is placed by its `.worktrees/<id>` path when it has one. Everything else is one `other` group, so the totals add up to the host.
3. Take one `ps` listing per sample, asynchronously, with a timeout. A sample that is still running is not overlapped, and a failed sample is recorded as failed with its error, never skipped in silence.
4. Write each sample as one record through `createFileLog` (`~/.ai-sdlc/logs`, DEC-0574). Keep the record at or below 1.5 KB on average, about 13 MB a day, so 14 days fit in the 500 MB folder limit with the other logs.
5. Keep the last hour in memory for reads. Never record full command lines: they can hold secrets. Record the group, the program name and the pid.

## Acceptance Criteria

- [ ] #1 With no app connected, a running service writes one sample every 10 seconds with every field listed above.
- [ ] #2 A test with a fixed process list places processes in the right project, session and task, and the groups plus `other` equal the total.
- [ ] #3 Launch rate is right across a wrap of the process id counter, and resets when the host restarts.
- [ ] #4 A failed or slow `ps` produces a record that says so, and samples never overlap.
- [ ] #5 No record holds a command line or an environment value.
- [ ] #6 The idle service stays under 2% of one core over 5 minutes with sampling on (the AISDLC-1638 limit); both `ps -o time` readings are in the PR.
- [ ] #7 The runbook describes the sampler, the record and where the log is.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "I want a system resource monitoring enabled for the desktop application, that includes all resources. disk, memory, cpu, what limits we have configured and continous monitoring and logging of resources kind of like what top-c does but what specifically applies to ai-sdlc".
- **Incident, 2026-12-24.** The host panicked at 19:52 after 33 days up. From 18:02:06 every newly started process was refused the directory service, so launchd jobs (the watchdog included) failed for two hours while running processes went on. The suspected cause, not proven, is the 32-bit process version counter passing 2^31. With no executor running, the host still started about 260 processes per second. Nothing recorded load, memory or launch rate, so the cause could only be inferred.
- **Measured, 2026-12-25.** One `ps -Ao` listing of about 880 processes took 0.05 s of wall time and 0.04 s of CPU.
- **Knowledge store.** `cli-context query "resource limits load headroom desktop app monitoring"` returned no entries on 2026-12-25.
- **Records.** RFC-0066 (control service), RFC-0071 with DEC-0574 (log folder and retention) and DEC-0575 (JSONL is the record), AISDLC-1638 (idle CPU limit), AISDLC-1691 (log module), AISDLC-1646 (disk report).
