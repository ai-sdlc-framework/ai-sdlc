---
id: AISDLC-1590
title: 'Downloadable unsigned desktop app builds for macOS, Windows and Linux on a GitHub release'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - feature
  - desktop-app
  - release
dependencies:
  - AISDLC-1563
  - AISDLC-1564
references:
  - .github/workflows/release.yml
  - .github/workflows/ai-sdlc-gate.yml
  - release-please-config.json
  - .release-please-manifest.json
  - desktop-app/package.json
  - desktop-app/README.md
  - desktop-app/src-tauri/tauri.conf.json
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
priority: high
---

## Description

**Operator direction (2026-12-13, planner session).** As a first step before signing, people other than the operator can download and install the desktop app, accepting the operating system's warning for an unsigned app. Platforms: macOS (Apple Silicon and Intel), Windows and Linux. The operator also gave the go to publish `@ai-sdlc/control-service` and `@ai-sdlc/control-contract` (AISDLC-1574), without which a downloaded app has no service to connect to.

**Where it fits RFC-0066.** Phase 4 ships an unsigned development build; phase 8 (AISDLC-1573) is the signed, notarized build and waits for the operator's Apple Developer Program membership (DEC-0490, class c). This task adds only the distribution of the unsigned build. It does not sign, notarize or add an update feed or tray icon, and it does not touch AISDLC-1573.

**Today.** `ai-sdlc-gate.yml` (job `desktop-app`, AISDLC-1562) builds the unsigned app on macOS with `tauri build --no-bundle` for every PR that touches `desktop-app/` or `control-contract/`. Nothing builds an installer and nothing publishes one. `release.yml` runs release-please on every push to `main` and publishes npm packages; `desktop-app` is not a release-please component (`private: true`, version `0.0.0`).

**Five-step review (requirements first).**

1. **Requirement questioned.** The operator asked for it directly; signing is explicitly deferred. It stands.
2. **Deleted.** No update feed, tray icon, installer customisation or store listing.
3. **Simplified.** Reuse the Tauri bundler and the existing release-please flow; one build per platform in a matrix; no new release mechanism.
4. **Accelerated.** A tester gets the app from a release page instead of installing Rust and building from source.
5. **Automated.** The release is cut by release-please like the other components; no hand-uploaded artifacts.

**Required behaviour.**

- **Release component.** `desktop-app` becomes a release-please component with its own tag (`desktop-app-v<version>`). Its GitHub release is never marked `Latest`, so the plugin release keeps that flag. The package stays unpublished to npm (`private: true` stays).
- **Build matrix.** When release-please creates a `desktop-app` release, `release.yml` builds the Tauri bundles and attaches them to that release: macOS `.dmg` for Apple Silicon and Intel (separate or universal; say which in the PR body), Windows `.msi` or NSIS `.exe`, Linux `.AppImage` and `.deb`. A checksum file (SHA-256) for every artifact is attached too.
- **macOS ad-hoc signature.** The macOS app is ad-hoc signed (no identity, no account) so it runs on Apple Silicon; it is not notarized. No signing secret is read by any job of this task.
- **Install notes.** The release body and `desktop-app/README.md` give per-platform first-run steps for an unsigned app: macOS System Settings, Privacy & Security, Open Anyway (and the `xattr` alternative); Windows SmartScreen, More info, Run anyway; Linux `chmod +x` for the AppImage. Each step is checked against the platform's primary documentation and cited in the PR body. They also state the prerequisite: the control service installed with `cli-hierarchy service install` (for a user without a repository checkout that works once the control packages are on npm; this task does not wait for that and the notes say so).
- **Fork and trust safety.** The build job runs only on `push` to `main` of this repository and `workflow_dispatch`, never on `pull_request` from a fork; it gets `contents: write` only for the upload step's job; every action is pinned to a commit SHA as the existing workflows are.
- **PR check unchanged.** The `desktop-app` job in `ai-sdlc-gate.yml` keeps building on macOS per PR; extending it to bundle (not only `--no-bundle`) on macOS is allowed if it stays under its 45-minute timeout. No new required check.
- **Recovery.** A `workflow_dispatch` input rebuilds and re-attaches the bundles for an existing `desktop-app` tag, as `force_publish` does for npm.
- CHANGELOG.md is owned by release-please and is not edited by hand.

## Context

Knowledge store: `cli-context query` for "desktop app release unsigned tauri build" and "npm trusted publisher release packages" returned no entries (2026-12-13). Decisions: DEC-0490 (Tauri shell; signing account is class c), DEC-0476 (npm trusted publishers for AISDLC-1542). Related tasks: AISDLC-1562 (unsigned build in CI, landed), AISDLC-1573 (signed build, parked on the operator), AISDLC-1574 (publish the control packages, operator go given 2026-12-13, waits for the trusted publisher registration).

## Acceptance Criteria

- [ ] #1 `release-please-config.json` and `.release-please-manifest.json` declare `desktop-app` as a component tagged `desktop-app-v<version>`, and its release is not marked `Latest`; a test or config check asserts both.
- [ ] #2 `release.yml` has a matrix job that, when the `desktop-app` release is created, builds macOS (Apple Silicon and Intel), Windows and Linux bundles and attaches them with a SHA-256 checksum file to that release; a `workflow_dispatch` input re-runs it for an existing tag.
- [ ] #3 The job runs only for this repository on `push` to `main` or `workflow_dispatch`, holds `contents: write` only where it uploads, reads no signing secret, and pins every action to a commit SHA; a workflow test asserts these.
- [ ] #4 The macOS bundle is ad-hoc signed and not notarized; the PR body shows the bundle configuration that does this and how it was verified.
- [ ] #5 `desktop-app/README.md` and the release body template give cited first-run steps for an unsigned app on each platform and state the control service prerequisite.
- [ ] #6 The PR body reports a dry run of the matrix (for example `workflow_dispatch` on a branch tag, or the bundle step run per platform in CI) with the produced artifact names and sizes.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
