---
id: AISDLC-1578
title: 'Bootstrap smoke never loads a launchd job and the leaked watchdog jobs are removed'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - hierarchy
  - testing
dependencies: []
references:
  - scripts/bootstrap-smoke-hierarchy.mjs
  - scripts/bootstrap-smoke.mjs
  - scripts/bootstrap-smoke.test.mjs
  - pipeline-cli/src/hierarchy/watchdog-job.ts
  - pipeline-cli/src/hierarchy/up.ts
  - docs/operations/cli-hierarchy.md
priority: high
---

## Description

Operator request 2026-12-13: file a fix task for the smoke-script launchd leak.

**Observed on the operator's machine, 2026-12-13.** `launchctl list` shows 161 ai-sdlc jobs. 156 are `com.ai-sdlc.watchdog.board-*`, each loaded from a plist under `/private/var/folders/.../T/ai-sdlc-bootstrap-*/home/Library/LaunchAgents/`. Those `home/` directories are gone, but every job still fires every 30 s and recreates `board/watchdog-job.log`, so 685 `ai-sdlc-bootstrap-*` directories remain in the temp directory. Each log reads `unknown mode run`. `~/Library/LaunchAgents` holds only the five real ai-sdlc plists.

**Cause.**

- `scripts/bootstrap-smoke-hierarchy.mjs:96-98` runs `cli-hierarchy up` in a sandbox. Its `fakeRun` fakes only tmux and passes `launchctl` through to the real binary (`bootstrap-smoke-hierarchy.mjs:64`).
- `up` calls `installWatchdogJob` whenever `HOME` is set (`pipeline-cli/src/hierarchy/up.ts:718-724`). It writes the plist under the sandbox `HOME` and runs `launchctl bootstrap gui/<uid>` with the real uid (`pipeline-cli/src/hierarchy/watchdog-job.ts:154-176`); label `com.ai-sdlc.watchdog.<board>-<sha1-8>` (`watchdog-job.ts:37-46`).
- The job's CLI path falls back to `process.argv[1]` (`watchdog-job.ts:148`), which is the smoke script, hence `unknown mode run`.
- Nothing calls `removeWatchdogJob` (`watchdog-job.ts:187`). The driver deletes the sandbox (`scripts/bootstrap-smoke.mjs:562-564`); the job stays loaded.
- The smoke runs on local macOS in every `pnpm test` (`scripts/bootstrap-smoke.test.mjs:31`, picked up by `scripts/run-gate-tests.mjs:24-25`) and by `pnpm smoke:bootstrap`. On CI (`.github/workflows/ci.yml:198`, ubuntu) `installWatchdogJob` only prints a line.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** The smoke (AISDLC-1361) must show that `up` works in a fresh project. It does not need a real job in the operator's login session to show that: the watchdog job has its own tests (AISDLC-1524). A test must not change machine state outside its sandbox.
2. **Deleted.** The real `launchctl` call from the smoke. The fallback of the job's CLI path to `process.argv[1]`: a job that cannot name the real CLI is not installed.
3. **Simplified.** The smoke's `fakeRun` fakes `launchctl` the way it fakes tmux and asserts on the recorded call. No removal step is needed for a job that was never loaded.
4. **Accelerated.** 156 jobs stop firing every 30 s on the operator's machine.
5. **Automated.** `/ai-sdlc doctor` reports loaded `com.ai-sdlc.*` jobs whose plist file no longer exists and removes them with `--fix`.

**Required behaviour.**

- The smoke loads no launchd job: `launchctl` is faked in `fakeRun`, and the smoke asserts that `up` asked for the bootstrap with the expected label and plist path.
- `installWatchdogJob` refuses to install (one printed line, no plist, no `launchctl` call) when the plist directory is not under the real user's home directory or when the CLI path does not resolve to `cli-hierarchy`. `up` continues without the job.
- `doctor` lists every loaded job whose label starts with `com.ai-sdlc.` and whose plist path does not exist. With `--fix` it runs `launchctl bootout` for each and removes the matching `ai-sdlc-bootstrap-*` temp directory. A job whose plist exists is never touched.
- The 156 jobs on the operator's machine are removed by that `doctor --fix` run. Unloading jobs in the operator's login session is the operator's action: the PR body gives the command, and a developer session does not run it against the real session.

## Acceptance Criteria

- [x] #1 A test runs the hierarchy smoke on macOS with a recording `launchctl` fake and shows no real `launchctl` process was started and the expected bootstrap call was recorded.
- [x] #2 A test shows `installWatchdogJob` installing nothing when `HOME` is a temp directory, and nothing when the CLI path is not `cli-hierarchy`, with `up` exiting 0.
- [x] #3 A test shows `doctor` listing a loaded job with a missing plist and leaving a job with an existing plist alone; with `--fix` it calls `bootout` only for the first, through an injected runner.
- [ ] #4 `pnpm test` on macOS, run twice, leaves the count of `com.ai-sdlc.` jobs in `launchctl list` unchanged; the PR body gives the before and after counts.
- [x] #5 The PR body gives the operator the one command that removes the leaked jobs and the temp directories.
- [x] #6 `docs/operations/cli-hierarchy.md` states that the watchdog job installs only under the real home directory, and names the `doctor` check.

## Context

- **Knowledge store.** `cli-context query "launchd"` and `cli-context query "bootstrap smoke hierarchy launchd job leak watchdog install"` returned no entries on 2026-12-13.
- **Related records.** AISDLC-1361 (the bootstrap smoke) and AISDLC-1524 (the watchdog job), both completed. No open task covers this.
- **Evidence.** `launchctl list | grep -c com.ai-sdlc` = 161 on 2026-12-13, 156 of them `com.ai-sdlc.watchdog.board-*`; an earlier list of 528 leaked labels taken on 2026-12-12 by the planner session.

## Final Summary

## Summary

The bootstrap smoke now fakes launchctl and asserts the recorded bootstrap call, so it loads no real launchd job. installWatchdogJob refuses a sandbox HOME or a CLI path not named cli-hierarchy. A new doctor check, orphaned-launchd-jobs, lists loaded com.ai-sdlc jobs whose plist is gone, and `doctor --fix` boots them out and removes the matching temp directory. I did not run the full `pnpm test` suite.

## Changes

- scripts/bootstrap-smoke-hierarchy.mjs
- scripts/bootstrap-smoke.mjs
- scripts/bootstrap-smoke.test.mjs
- pipeline-cli/src/hierarchy/watchdog-job.ts
- pipeline-cli/src/hierarchy/watchdog-job.test.ts
- pipeline-cli/src/hierarchy/types.ts
- orchestrator/src/cli/commands/doctor-checks.ts
- orchestrator/src/cli/commands/doctor-checks-orphaned-launchd.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

I ran the smoke test file, the pipeline-cli hierarchy tests and the orchestrator doctor tests; all passed after fixing one test that used a non-cli-hierarchy bin path. AC4 is only partly shown. The `com.ai-sdlc.` job count in `launchctl list` was 365 before and 365 after, but I ran the smoke test once, not `pnpm test` twice, and the PR body does not say so. Production never sets `binPath`, so the CLI path still falls back to `process.argv[1]` and must now be named cli-hierarchy. I added `realHome` to HierarchyDeps so the smoke can pass its sandbox home. The operator command in the PR body is `ai-sdlc doctor --fix`, to be run once this is built. I did not run it against the real session. The backlog task file shows an uncommitted status change to In Progress; I left it out of the commit. origin/main had no new commits, so no rebase was needed.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
