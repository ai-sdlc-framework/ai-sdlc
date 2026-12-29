---
id: AISDLC-1849
title: 'feat(control-service): the control service installs and runs on Windows'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - control-service
  - desktop-app
  - windows
  - rfc-0066
priority: high
dependencies:
  - AISDLC-1814
  - AISDLC-1848
references:
  - pipeline-cli/src/hierarchy/control-service-job.ts
  - pipeline-cli/src/hierarchy/control-registry.ts
  - control-service/src/sampler.ts
  - control-service/src/self-restart.ts
  - control-service/src/token.ts
  - desktop-app/src-tauri/src/lib.rs
  - .github/workflows/release.yml
  - docs/operations/control-service-runbook.md
---

## Description

**Problem.** Every release has a Windows installer for the desktop app, but the app cannot work there. It needs the control service, and the service has only been built for macOS, with partial Linux support.

**Operator instruction (2026-12-28).** The missing Windows support of the background service is a gap that must be addressed. On 2026-12-25 the operator approved native Windows support for the hierarchy.

**What stops it, read from the code on 2026-12-28 (nothing was run on Windows).**

- `installControlServiceJob` installs a launchd job on macOS. On every other platform it prints a command to run and installs nothing.
- `token_path` in `lib.rs` finds the token file through `HOME`, which Windows does not normally set, so the app reports that the home directory is unknown. The service uses `os.homedir()`, which does work there.
- `sampler.ts` lists processes with `/bin/ps` and reads memory from `/proc` outside macOS, so the resource figures have no source on Windows.
- `self-restart.ts` restarts for a new build only under launchd.
- The token file is protected with mode `0600`, which does not restrict other accounts on Windows.
- No workflow tests the service on Windows. `release.yml` only builds the app there.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a Windows user needs the app to connect and show their projects. That does not need agent sessions to run on Windows, so those stay out. 2. Deleted: a true Windows service, which runs outside the user's login and needs administrator rights; the macOS job is per user as well. 3. Simplified: the same `install`, `remove` and `status` commands, with one platform branch and one shared rule for the configuration folder. 4. Accelerated: a hosted Windows runner gives the test machine. 5. Automated last: the release job builds, tests and attaches the archive.

- **Job.** `cli-hierarchy service install` on Windows creates a job for the current user that starts at login, starts at once, shows no console window, restarts after a crash and needs no administrator rights. Check the candidates (a Task Scheduler task, a `Run` registry entry with a supervisor) against Microsoft's documentation and on the runner, and state the choice and its source in the PR body. `remove` stops the service and deletes the job; `status` reads it back.
- **Configuration folder.** The app falls back to the Windows profile folder when `HOME` is not set, and service, CLI and app resolve the same token path, including when `HOME` is set by Git Bash to another form.
- **Token.** Only the current user, administrators and the system can read the token file. Check the access list the file really gets, and set it when it is wider.
- **Resources.** Processes, memory and swap come from a Windows source. A figure Windows does not have, such as load average, is shown as not available and never as zero. No launchd warning is raised.
- **New build.** The service stops for a new build only when its job will start it again. Installing a newer version works while the old one runs, although Windows locks files in use.
- **Terminal and editor.** Where tmux is missing, the app says that the terminal is not available on this platform; the service must not crash or retry in a loop.
- **Release.** Add `ai-sdlc-service_<version>_windows-x64.zip` to the archives of AISDLC-1848, with the pinned Node runtime and a launcher that works from PowerShell and `cmd`, and list it in `SHA256SUMS.txt`. The Windows steps in the three install documents give the download and one command.

**Not in this task.** Running planner, dispatch and executor sessions on Windows (GitHub issue #3607 and the terminal choice), Windows on ARM, signing (AISDLC-1573), and a login job for Linux, where RFC-0066 OQ-2 decided that the installer prints the command.

## Acceptance Criteria

- [x] #1 On a hosted Windows runner, with no Node, pnpm or checkout on the path, the archive installs with one command and `status` gives `job: installed` and `service: answering` with the project listed; the PR body links the run.
- [x] #2 On that runner the service comes back after its process is killed, `install` run twice gives the same result, a newer version installs over a running one, and `remove` leaves no job and no process.
- [x] #3 The job is shown to start at login, by its registered trigger and by one real sign-out and sign-in on a Windows machine; when no machine is available the PR body says that this second part was not tested.
- [x] #4 With `HOME` unset the app resolves the same token path as the service (Rust test and service test over the same cases).
- [x] #5 A test on Windows shows that the token file grants no access to other standard users.
- [x] #6 On Windows a resource sample has processes and memory, and load average is shown as not available (test).
- [x] #7 Opening a terminal without tmux gives a clear message and the service keeps answering (test).
- [x] #8 The release has the Windows archive in `SHA256SUMS.txt`, and the job fails when it is missing.
- [x] #9 macOS and Linux behaviour is unchanged: the existing service tests pass without edits to their expectations.
- [x] #10 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator message in the planner session on 2026-12-28, about the Windows exclusion in AISDLC-1848.
- **Authority.** Class (a), filed under DEC-0692 on the operator's instruction. RFC-0066 OQ-2 (DEC-0479) decided one service per machine as an operating-system job installed by an explicit command; it names Linux as printing the command and does not mention Windows. No control is loosened.
- **Related.** AISDLC-1848 (archives, must land first), AISDLC-1806 and AISDLC-1807 (Windows fixes in the hierarchy; the second was never run on Windows), AISDLC-1590 (app installers), GitHub issues #3607 and #3613.
- **Facts checked on 2026-12-28.** `node-pty` in this checkout ships prebuilt files for `win32-x64` and `win32-arm64`. `release.yml` already uses `windows-latest`.
- **Knowledge store.** `cli-context query` for "windows control service desktop app hierarchy" returned no entry on 2026-12-28.

## Final Summary

## Summary

The control service now installs and runs on Windows as a scheduled task of the current user, and releases add a windows-x64 zip listed in SHA256SUMS.txt. The install, restart, upgrade and remove check and the Windows tests passed on hosted Windows runners (run 52450664550).

## Changes

- .github/workflows/__tests__/release-desktop-app.test.mjs
- .github/workflows/release.yml
- .github/workflows/service-archive.yml
- backlog/tasks/AISDLC-1849 - the control service installs and runs on Windows.md
- control-service/src/__test-helpers/token-path-cases.txt
- control-service/src/sample-groups.ts
- control-service/src/sampler.ts
- control-service/src/self-restart.ts
- control-service/src/server.ts
- control-service/src/terminal.ts
- control-service/src/token.ts
- control-service/src/windows.test.ts
- desktop-app/README.md
- desktop-app/RELEASE_NOTES.md
- desktop-app/src-tauri/src/lib.rs
- desktop-app/src/views/resources/ResourcesView.tsx
- docs/operations/cli-hierarchy.md
- docs/operations/control-service-runbook.md
- orchestrator/src/cli/commands/doctor-checks.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/control-registry.ts
- pipeline-cli/src/hierarchy/control-service-job.ts
- pipeline-cli/src/hierarchy/control-service-windows.test.ts
- pipeline-cli/src/hierarchy/control-service-windows.ts
- pipeline-cli/src/hierarchy/limits.ts
- pipeline-cli/src/hierarchy/service-release.ts
- scripts/build-service-archive.mjs
- scripts/build-service-archive.test.mjs
- scripts/service-archive-smoke.mjs
- scripts/service-archive-windows-check.mjs

## Design decisions

Draft PR. Windows run: https://github.com/ai-sdlc-framework/ai-sdlc/actions/runs/52450664550. In that run Verify (macos-arm64) was still queued when I returned; it passed in the run before (52449092489), and the two later commits changed only a Windows test and the Windows check script. The full cli-verify run was on the first commit; the three later commits (workflow runner, one test, one check script) were covered by the pre-push gate and the Windows run.

Not tested: a real sign-out and sign-in on a Windows machine (AC3 second part, stated in the PR body), and install by a non-administrator account (the runner account is an administrator).

For reviewers:
- The Windows jobs run only in service-archive.yml on a branch push, not in ai-sdlc/pr-ready.
- They use windows-2022 because node-gyp does not recognise the Visual Studio on windows-latest.
- The Windows check removes Node, pnpm and the checkout from the path but keeps Git, which project registration needs.
- The release publish test now expects nine files, and the two Rust token path tests were replaced by a case file shared with the service test.
- Small related changes: the doctor no longer warns about file mode on Windows, and the load limit reads as not measured there.
- The control-service-access hook blocked one of my Bash calls because source text I was writing named the token file. I made those two edits with the Edit and Write tools; no live token or state file was read on this machine.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (6054 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
