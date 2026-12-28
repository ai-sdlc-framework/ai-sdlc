---
id: AISDLC-1848
title: 'feat(release): every release carries a prebuilt control service'
status: In Progress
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

- [ ] #1 A release workflow run, or a run of the same job from a branch that publishes nothing, produces the three archives; the PR body links it and lists their sizes.
- [ ] #2 CI unpacks each archive on its own platform with no Node, pnpm or checkout on the path, starts the service from it, and gets an answer from an authenticated `meta` call.
- [ ] #3 On macOS a check shows that `ai-sdlc-service install` run in a project gives `job: installed` and `service: answering` with the project listed, still does after the unpacked download is deleted, and that `remove` clears the job. It uses its own home folder and job label and does not touch an installed service.
- [ ] #4 The in-app terminal dependency (`node-pty`) loads from each archive, including Linux, where the package ships no prebuilt file.
- [ ] #5 The release has five app files, three service archives, and a `SHA256SUMS.txt` that covers all eight; a missing file fails the job (test or workflow run).
- [ ] #6 A service started from an archive makes no self update attempt, and `service status` shows its version with no checkout warning (test).
- [ ] #7 The install steps in the three documents contain no clone or build step outside the contributor section.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator instruction in the planner session on 2026-12-28, after the first install guide for desktop app 0.5.0.
- **Authority.** Class (a), filed under DEC-0692 on the operator's instruction. No control is loosened: the archives are unsigned like the app, and the checksum list covers them.
- **Facts checked on 2026-12-28.** `@ai-sdlc/control-service` and `@ai-sdlc/control-contract` return 404 on npm. `node-pty` in this checkout has prebuilt files for macOS and Windows only. The Node 22 binary is 108 MB before compression.
- **Related.** AISDLC-1573 (signing), AISDLC-1574 (npm), DEC-0490 (Tauri shell), RFC-0066 OQ-2 (explicit install command).
- **Knowledge store.** `cli-context query` for "desktop app control service packaging npm install" returned no entry on 2026-12-28.
