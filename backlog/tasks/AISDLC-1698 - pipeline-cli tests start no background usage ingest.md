---
id: AISDLC-1698
title: "fix(pipeline-cli): tests start no background usage ingest"
status: In Progress
priority: high
labels:
  - bug
  - testing
  - performance
dependencies: []
references:
  - pipeline-cli/vitest.config.ts
  - pipeline-cli/src/cli/hierarchy.test.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/usage/launch.ts
---

## Description

Tests in `hierarchy.test.ts` run dispatch ticks. A tick calls `launchUsageIngestDetached(usageIngestOptions(repoRoot))` unless the test injects `usageIngest`, so a test can start a real, detached `cli-usage.mjs ingest`. Its working directory is the test's temp folder (`hierarchy-cli-*`), which the test deletes.

On macOS, `process.cwd()` in a deleted directory falls back to a libc routine that lists the parent folder. On the operator's machine the parent is the user temp folder, whose directory entry is about 30 MB. The process then reads the disk for minutes. Its `--max-seconds 30` limit does not help, because the time goes into one blocking call.

On 2026-12-23 one such process (pid 80086, `VITEST=true`, parent pid 1) had run for almost 3 minutes. The disk was at 10,000 to 18,000 reads per second, against 1,400 to 4,000 in the minutes before it started. The watchdog ran late again and dispatch ticks took 21 to 28 seconds. A new test of AISDLC-1681.1 had the same fault with another command and is fixed in that task.

A test that starts a real ingest is also not isolated: it can read the user's real session files.

## Context

- Knowledge store: no entry for this topic (`cli-context query "escalation files watchdog"`, 2026-12-23).
- Evidence: `lsof` showed the deleted working directory and the open temp folder; `sample` showed the time in `uv_cwd`, `__private_getcwd`, `readdir`.
- The size of the temp folder is a separate question and is not part of this task.

**Five-step review (requirements first).** 1. Requirement questioned: no tick test needs a real ingest; the launcher has its own tests with a fake bin. 2. Delete: the real launches from tests go away. 3. Simplify: use the existing switch `AI_SDLC_USAGE_INGEST=off`, set once for the package's tests, not a stub in each test. 4. Accelerate: test runs stop slowing the disk for every session on the machine. 5. Automate: one test pins it.

**Fix.** Set `AI_SDLC_USAGE_INGEST=off` for all pipeline-cli tests in the Vitest configuration. Tests of the launcher and of the ingest command that need the switch on set it themselves. Production behaviour does not change.

## Acceptance Criteria

- [ ] #1 With the package's Vitest configuration, a tick run without an injected `usageIngest` starts no `cli-usage.mjs ingest` process; a test pins this.
- [ ] #2 The existing tests of `launch.ts` and of the ingest command still cover the switched-on case.
- [ ] #3 After a full run of the pipeline-cli tests, no `cli-usage.mjs ingest` process with `VITEST` in its environment is left; the PR body shows the check.
- [ ] #4 No production file changes the default of the switch.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
