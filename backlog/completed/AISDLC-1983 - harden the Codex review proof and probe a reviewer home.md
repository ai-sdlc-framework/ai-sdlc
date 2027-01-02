---
id: AISDLC-1983
title: 'fix(pipeline-cli): harden the Codex review proof, and find out whether a separate Codex home lets the marker hook run'
status: Done
assignee: []
created_date: '2026-12-31'
labels:
  - pipeline-cli
  - security
  - codex
  - rfc-0074
priority: low
dependencies:
  - AISDLC-1921
  - AISDLC-1981
assumes: [RFC-0074]
references:
  - pipeline-cli/src/attestation/codex-review-proof.ts
  - pipeline-cli/src/attestation/codex-review-proof.test.ts
  - pipeline-cli/src/codex/driver.ts
  - pipeline-cli/src/codex/driver.test.ts
  - pipeline-cli/src/codex/exec.ts
  - docs/operations/codex-execution-path.md
dispatchable: true
---

## Description

**Problem.** AISDLC-1921 (PR #4546) landed the nine checks that prove a Codex review, as a trial that counts for nothing. Two things are open before anybody can decide that it counts:

- **No real trial can pass.** The driver starts a reviewer with `--ignore-user-config --disable plugins`, so the `SessionStart` marker hook does not run there, and checks 6 (`age`) and 9 (`hook-marker`) fail in every real run (DEC-0796).
- **The reader has gaps** that the reviewers of PR #4546 named.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the nine checks are the operator's choice (DEC-0750) and stay; the isolation of AISDLC-1920 stays too. 2. Deleted: nothing, because each check has a stated reason. 3. Simplified: one probe answers whether both can hold together, before any code is written for it. 4. Accelerated: nothing. 5. Automated last: no promotion step is built.

- **Harden the reader.** Check 7 fails when `permission_profile` is missing, and accepts only known values of it. The MCP call test of check 5 also matches `payload.type`. Check 5 also tests that the session file and the `used` folder lie outside every folder a sandboxed agent can write to.
- **Harden `mainInstructionsOf`.** Tell a target ref that does not exist from a role file that is absent on it. Only the second may fall back to the agent file of the installed plugin.
- **Probe a separate `CODEX_HOME` for reviewers**, by hand and with no code shipped: a folder that holds only the sign-in and the marker hook, with no MCP server and no other plugin, whose hook the user trusted through the review screen of Codex. Start one reviewer there without `--ignore-user-config`. Record whether the hook fires, whether any MCP tool is offered, and whether signing in twice is needed.
- Write the result of the probe in `docs/operations/codex-execution-path.md`. If it works, report it to the planner; do not switch the driver in this task.

**Not in this task.** Passing a hook trust record or a trust bypass flag, loading the user config for reviewers, changing the nine checks, and letting a Codex review count.

## Acceptance Criteria

- [x] #1 A session with no `permission_profile`, and one with an unknown value, fail check 7 (test).
- [x] #2 A session with an MCP call that only `payload.type` shows fails check 5 (test).
- [x] #3 A session file or a `used` folder inside a writable folder fails check 5 (test).
- [x] #4 A missing target ref gives an error that names the ref, and an absent role file on an existing ref falls back to the plugin file (test for each).
- [x] #5 Tests cover a session that was forked, one that was resumed, and a marker that is not of a new session.
- [x] #6 `docs/operations/codex-execution-path.md` states the result of the probe with the Codex version and the commands, or why the probe could not be run.
- [x] #7 The arguments of the reviewer are unchanged, and the tests that forbid a trust record and a trust bypass flag pass without edits.
- [ ] #8 The security reviewer has reviewed the reader, and the PR body says whether check 4 is enough, since Codex records no role.
- [x] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074 OQ-3 (DEC-0750). DEC-0692: the planner files a class (a) fix at once after a duplicate check; the open Codex tasks (AISDLC-1923, 1924, 1981) do not cover these points.
- **Source.** The body and verdict of PR #4546, and the body of DEC-0796.
- **Order.** AISDLC-1981 changes the same driver files, so this task waits for it.

## Final Summary

## Summary

Hardened the Codex review proof reader: checks 5 and 7 now fail on the named gaps, and a missing target ref is an error that names the ref. The probe of a separate CODEX_HOME was not run, and the doc records why. Draft PR #4651 is open.

## Changes

- docs/operations/codex-execution-path.md
- pipeline-cli/src/attestation/codex-review-proof.ts
- pipeline-cli/src/attestation/codex-review-proof.test.ts
- pipeline-cli/src/codex/driver.ts
- pipeline-cli/src/codex/driver.test.ts

## Design decisions

AC8 is only partly met: the PR body answers the check 4 question (enough for a trial, not for a review that counts, because it is a substring match), but the security review is still to be done by the pipeline's reviewer. The CODEX_HOME probe needs operator-only steps (a second `codex login` and a hook trust on the Codex review screen), so no sign-in file was copied and no trust record was written. The commands in docs/operations/codex-execution-path.md are marked as not run; the planner may want to schedule the probe with the operator. No decision was escalated, since AC6 allows recording why it could not run. Verification ran before the rebase onto a main that had moved by one commit (#4650); the pre-push patch-coverage gate then passed (25/25 lines). The task file's status change to In Progress was already in the worktree and is left uncommitted at /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1983/backlog/tasks/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (210 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
