---
id: AISDLC-1848
title: 'feat(release): every release carries a prebuilt control service'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - release
  - control-service
  - desktop-app
  - rfc-0066
priority: high
dependencies: []
references:
  - .github/workflows/release.yml
  - pipeline-cli/src/hierarchy/control-service-job.ts
  - control-service/package.json
  - desktop-app/RELEASE_NOTES.md
  - desktop-app/README.md
  - docs/operations/control-service-runbook.md
---

## Description

**Problem.** A person who wants the desktop app must clone this repository and build it. The release has installers for the app, but the app shows nothing without the control service, and the service has no download. On 2026-12-28 the install steps sent to a first outside user needed Git, Node, pnpm, a clone and a full build.

**Operator instruction (2026-12-28).** Prebuilt binaries are built with every release and the install steps point to them. Nobody builds locally to install.

**What exists.** `release.yml` builds the app per platform and attaches five files and `SHA256SUMS.txt` to the `desktop-app-v<version>` release. `cli-hierarchy service install` finds the service as a `control-service/` folder beside the code that runs, or by resolving the npm package. The two packages are not on npm; AISDLC-1574 covers that and waits on the operator's npm account setup.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a user needs the service running, not a checkout, a package manager or an npm account. 2. Deleted: the clone, `pnpm install` and `pnpm build` from the install steps. 3. Simplified: one archive per platform in the folder layout the installer already looks for. 4. Accelerated: the user downloads one file and runs one command. 5. Automated last: the release job builds, tests and attaches the archives.

- **Archive.** For macOS arm64, macOS x64 and Linux x64, build `ai-sdlc-service_<version>_<platform>.tar.gz`. It holds a pinned Node runtime with its licence, `control-service/` and `pipeline-cli/` built with their production dependencies, and one launcher, `ai-sdlc-service`, which passes `install`, `remove` and `status` to `cli-hierarchy service`. The Node download is checked against the checksums that Node publishes.
- **Stable location.** `ai-sdlc-service install` copies the archive's content to a versioned folder in the user's own data folder and writes the job with that path, so the download can be deleted. Installing a newer version replaces the job, and running it twice gives the same result.
- **Release.** Attach the archives to the same `desktop-app-v<version>` release and list them in `SHA256SUMS.txt`. The publish step now expects exactly five files; change that count with the new list. A missing platform fails the job, as today.
- **Install steps.** `RELEASE_NOTES.md`, the app README and the runbook give the download and install commands first, with `curl` for the archive, and move the checkout steps to a section for contributors.
- **App message.** When the service is not answering, the app names the download as well as `cli-hierarchy service install`.
- **Self update.** The service follows `main` only from a checkout. From an archive it must not try, and `service status` must not report a missing checkout as a fault.

**Not in this task.** Windows: the app looks up its token folder through `HOME`, which Windows does not normally set, and the job needs launchd; it is separate work. Signing and notarizing (AISDLC-1573). Publishing to npm (AISDLC-1574). Putting the service inside the app, which would change RFC-0066 OQ-2 (an explicit install command).

## Acceptance Criteria

- [x] #1 A release workflow run, or a run of the same job from a branch that publishes nothing, produces the three archives; the PR body links it and lists their sizes.
- [x] #2 CI unpacks each archive on its own platform with no Node, pnpm or checkout on the path, starts the service from it, and gets an answer from an authenticated `meta` call.
- [x] #3 On macOS a check shows that `ai-sdlc-service install` run in a project gives `job: installed` and `service: answering` with the project listed, still does after the unpacked download is deleted, and that `remove` clears the job. It uses its own home folder and job label and does not touch an installed service.
- [x] #4 The in-app terminal dependency (`node-pty`) loads from each archive, including Linux, where the package ships no prebuilt file.
- [x] #5 The release has five app files, three service archives, and a `SHA256SUMS.txt` that covers all eight; a missing file fails the job (test or workflow run).
- [x] #6 A service started from an archive makes no self update attempt, and `service status` shows its version with no checkout warning (test).
- [x] #7 The install steps in the three documents contain no clone or build step outside the contributor section.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator instruction in the planner session on 2026-12-28, after the first install guide for desktop app 0.5.0.
- **Authority.** Class (a), filed under DEC-0692 on the operator's instruction. No control is loosened: the archives are unsigned like the app, and the checksum list covers them.
- **Facts checked on 2026-12-28.** `@ai-sdlc/control-service` and `@ai-sdlc/control-contract` return 404 on npm. `node-pty` in this checkout has prebuilt files for macOS and Windows only. The Node 22 binary is 108 MB before compression.
- **Related.** AISDLC-1573 (signing), AISDLC-1574 (npm), DEC-0490 (Tauri shell), RFC-0066 OQ-2 (explicit install command).
- **Knowledge store.** `cli-context query` for "desktop app control service packaging npm install" returned no entry on 2026-12-28.

## Final Summary

## Summary

Each desktop app release now also carries the control service as a prebuilt archive for macOS arm64, macOS x64 and Linux x64, and `ai-sdlc-service install` runs it from a copy in the user's data folder. Draft PR 4349 is open, and its Service archive run 52405867450 built and verified all three platforms.

## Changes

- .github/workflows/release.yml
- .github/workflows/service-archive.yml
- .github/workflows/__tests__/release-desktop-app.test.mjs
- scripts/build-service-archive.mjs
- scripts/build-service-archive.test.mjs
- scripts/service-archive-smoke.mjs
- scripts/service-archive-job-check.mjs
- pipeline-cli/src/hierarchy/service-release.ts
- pipeline-cli/src/hierarchy/service-release.test.ts
- pipeline-cli/src/hierarchy/control-service-job.ts
- pipeline-cli/src/hierarchy/control-registry.ts
- control-service/src/server.ts
- control-service/src/update-status.test.ts
- desktop-app/src/service.ts
- desktop-app/src/views/resources/ResourcesView.tsx
- desktop-app/src/views/resources/resources-view.test.tsx
- desktop-app/README.md
- desktop-app/RELEASE_NOTES.md
- docs/operations/control-service-runbook.md
- docs/operations/cli-hierarchy.md

## Design decisions

PLEASE PASS ON TO THE PLANNER AND OPERATOR: my local run of the install check replaced the installed control service on this machine. The archive I tested had been built before my edits, so it ignored the separate job label and home folder. It ran twice: it booted out com.ai-sdlc.control-service, loaded a throwaway job under the same label, and that service overwrote ~/.config/ai-sdlc/control-service.token (and most likely control-service.json). I booted the throwaway job out and bootstrapped the unchanged installed plist (dated Dec 26) again. launchctl then showed it running from the main checkout, and still did at the end of the run. I did not read the token or state file or probe the port, so I have not confirmed that it answers; an open desktop app may need to reconnect. The check script now refuses to run unless the archive honours the separate label, and after the fix I ran it only on CI macOS runners.

Tests: cli-verify passed the build and the control-service, desktop-app and pipeline-cli tests (897). Its gate chain had 1 failure in 4230, a regex in my release notes test. I fixed it, re-ran that test file, the rest of the chain after test:gates, lint and format:check, all passing. I did not re-run the whole test:gates suite, and did not run the full `pnpm test` locally, so AC8 is left unclaimed for CI.

Archive sizes: linux-x64 87,070,610 bytes, macos-arm64 102,706,784, macos-x64 104,725,542.

For reviewers: the first Linux archive could not load node-pty, because the restored pnpm store held a module built on a newer image, so the service build job uses no cache. The launchd plist now sets HOME. Rebuilding an older tag with desktop_app_tag will now fail, since those tags predate the build script.

The backlog task file has an uncommitted status change (To Do to In Progress) that I did not make; I left it for the pipeline to finalize.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (6189 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
