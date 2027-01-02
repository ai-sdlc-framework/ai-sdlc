---
id: AISDLC-1999
title: 'fix(pipeline-cli): prove that a Codex reviewer gets no MCP server, and close three small driver gaps'
status: In Progress
assignee: []
created_date: '2027-01-01'
labels:
  - pipeline-cli
  - security
  - codex
  - rfc-0074
priority: low
dependencies:
  - AISDLC-1981
  - AISDLC-1983
assumes: [RFC-0074]
references:
  - pipeline-cli/src/codex/exec.ts
  - pipeline-cli/src/codex/driver.ts
  - pipeline-cli/src/codex/driver.test.ts
  - docs/operations/codex-execution-path.md
dispatchable: true
---

## Description

**Problem.** AISDLC-1981 (PR #4616) stops a Codex developer that would get an MCP server. Its reviewers left four points open, all confirmed in the code of that PR:

- **Reviewers are not checked.** `mcpProblem` runs for the developer only. A comment in `exec.ts` says a reviewer has no MCP tool at all, because it starts with `--ignore-user-config` and `--disable plugins`. Nobody has confirmed with a real run that this also keeps out a server from the project file `.codex/config.toml` of the worktree. An MCP server runs outside the sandbox, and the worktree holds the code under review.
- **The stop reason can hold secrets.** When `codex mcp list` fails or its output cannot be read, `mcpProblem` copies up to 600 characters of its stderr, or of its stdout when stderr is empty. The stdout can hold env values or headers of a configured server.
- **A failed rollback hides the failure.** `abort()` in `driver.ts` awaits `rollbackStatus` with no guard. When that throws, `failRun` never runs and the run is not recorded as failed.
- **A test can signal its own process group.** The test "drops the pipes of a grandchild that left the process group" calls `process.kill(pid, 'SIGKILL')` with the pid the child printed. If none was printed in time, the pid can be 0, and `kill(0)` ends the test runner.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: "no MCP tool for a reviewer" is already the stated rule in `exec.ts`; only its proof is missing. 2. Deleted: the copy of stdout in the stop reason. 3. Simplified: one real probe decides whether any reviewer code is needed. 4. Accelerated: nothing. 5. Automated last: a reviewer check is added only if the probe shows a gap.

- **Probe first.** In a scratch repository with a harmless MCP server in `.codex/config.toml`, find out whether `codex exec` with the exact arguments of a reviewer loads it, both when the project is trusted and when it is not. Write the commands, the Codex version and the result in `docs/operations/codex-execution-path.md`.
- If it loads, keep the server out of the reviewer or stop the run before the reviewer starts, as for the developer. If it does not, say so in the comment in `exec.ts` and add no code.
- Leave stdout out of the stop reason. Name the exit code, and pass stderr through the redaction the package already has.
- In `abort()`, catch an error of `rollbackStatus`, add it to the reason, and always call `failRun`.
- In the test, fail with a clear message when the pid is not a positive integer, before any `process.kill`.

**Not in this task.** The separate Codex home for reviewers (AISDLC-1983), changing the sandbox, and letting a Codex review count.

## Acceptance Criteria

- [ ] #1 `docs/operations/codex-execution-path.md` states the result of the reviewer probe for a trusted and an untrusted project, with the Codex version and the commands, or why the probe could not be run.
- [ ] #2 If a project server reaches a reviewer, a test shows that the run stops or that the server is off; if not, the PR body says that no code was needed.
- [ ] #3 A failing `codex mcp list` with a secret in stdout gives a stop reason without that secret (test).
- [ ] #4 When `rollbackStatus` throws, the run is recorded as failed with both reasons (test).
- [ ] #5 No test in `driver.test.ts` can call `process.kill` with a pid that is not a positive integer.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074. DEC-0692: the planner files a class (a) fix at once after a duplicate check; AISDLC-1923, 1924, 1980 and 1983 do not cover these points.
- **Source.** The body of PR #4616 ("Open and non-blocking") and the verdict of AISDLC-1981.
- **Order.** AISDLC-1981 holds the code this task changes. AISDLC-1983 changes the same files, so this task waits for it, and its probe of a reviewer home can answer part of the first point. AISDLC-1923 does not need to wait: its reviews run in Claude Code.
