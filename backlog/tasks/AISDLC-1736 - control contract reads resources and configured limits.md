---
id: AISDLC-1736
title: 'feat(control-contract): read resource samples and every configured limit'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - control-service
  - control-contract
  - observability
priority: high
dependencies:
  - AISDLC-1735
references:
  - control-contract/src/calls.ts
  - control-contract/src/version.ts
  - control-service/src/handlers.ts
  - pipeline-cli/src/hierarchy/executor-cap.ts
  - pipeline-cli/src/hierarchy/disk-report.ts
  - pipeline-cli/src/runtime/verify-slots.ts
  - reference/src/log/file-log.ts
  - vitest.shared.mjs
---

## Description
**Five-step review (requirements first).** 1. Requirement questioned: the limits that hold work are spread over env variables, `config.json`, `scale.json`, `pr-lifecycle.yaml` and code constants, so an operator cannot see why work is held without reading code. 2. Deleted: no second copy of a limit; each value is read from the module that enforces it. 3. Simplified: two read calls. 4. Accelerated: one place answers "what is the limit and how close are we". 5. Automated: a test fails when a listed limit and its enforcing constant differ.

**Change.**

1. `resources.read`: the newest sample, and a series for a chosen span (last hour from memory; up to 14 days from the log, reduced to at most 500 points that keep each point's maximum, so a short peak is not averaged away).
2. `resources.limits`: one row for each limit with its name, value, unit, current use where one is measured, the default, where the value was set (env variable, file or code) and what happens when it is reached. Rows: `executors.max`, board ceiling, the effective executor cap and the limit that set it, load headroom (load against cores, the 4 GiB memory floor), `resourceGate`, every `DISK_LIMITS` entry, the log limits, Vitest workers, verify slots, the test, verify and agent timeouts, the budget pacer and the GitHub quota.
3. A limit with no measured use says so. It never shows 0 for "not measured".
4. Read only: no call changes a limit. The contract version goes up by one minor.

## Acceptance Criteria

- [ ] #1 `resources.read` returns the newest sample and a series for one hour, 24 hours and 14 days, each at most 500 points, and a one-sample peak is still visible in the 14-day series.
- [ ] #2 `resources.limits` returns every row listed above, with the source of each value, for a project that uses defaults and for one that overrides them.
- [ ] #3 A test compares each code limit with the constant that enforces it.
- [ ] #4 When the cap is 0, the rows name the limit that caused it.
- [ ] #5 A 14-day read answers within 2 seconds and does not block other calls.
- [ ] #6 An older app still works with the new service (additive contract change).
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "I want a system resource monitoring enabled for the desktop application, that includes all resources. disk, memory, cpu, what limits we have configured and continous monitoring and logging of resources kind of like what top-c does but what specifically applies to ai-sdlc".
- **Incident, 2026-12-24.** The host panicked at 19:52 after 33 days up. From 18:02:06 every newly started process was refused the directory service, so launchd jobs (the watchdog included) failed for two hours while running processes went on. The suspected cause, not proven, is the 32-bit process version counter passing 2^31. With no executor running, the host still started about 260 processes per second. Nothing recorded load, memory or launch rate, so the cause could only be inferred.
- **Knowledge store.** `cli-context query "resource limits load headroom desktop app monitoring"` returned no entries on 2026-12-25.
- **Records.** AISDLC-1735 (the samples), RFC-0066 (the contract), DEC-0423 (local verify runs affected tests), AISDLC-1646 (disk limits), AISDLC-1675 (the executor cap row).
