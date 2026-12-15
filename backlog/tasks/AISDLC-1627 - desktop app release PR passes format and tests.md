---
id: AISDLC-1627
title: 'fix(release): the desktop-app release PR passes format check and the release test'
status: In Progress
assignee: []
created_date: '2026-12-14'
labels:
  - release
  - desktop-app
  - fix
priority: high
dependencies: []
references:
  - release-please-config.json
  - desktop-app/src-tauri/tauri.conf.json
  - .github/workflows/__tests__/release-desktop-app.test.mjs
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the release PR (#3421) must pass its required checks so the operator can release the desktop app with the 0.53.0 packages; the operator said to file this fix on 2026-12-14. It fails two checks on every run: (a) Lint & Format: release-please's `json` extra-file updater rewrites all of `desktop-app/src-tauri/tauri.conf.json`, expanding `"capabilities": ["main"]` onto three lines, which Prettier then rejects; (b) Build & Test: `release-desktop-app.test.mjs:26` asserts the manifest version of `desktop-app` equals `0.0.0`, which any release PR changes. 2. Deleted: the `extra-files` entry for `tauri.conf.json`. Tauri 2 accepts a path to a `package.json` as the config's `version` (`"version": "../package.json"`), so the app version comes from `desktop-app/package.json`, which release-please already bumps through the `node` release type. No `.prettierignore` entry, no custom updater. 3. Simplified: the test asserts the manifest version is a valid semver string, not a fixed value, and asserts `tauri.conf.json`'s `version` points at `../package.json`. 4. Accelerated: none. 5. Automated: none.

**Change:**
- `desktop-app/src-tauri/tauri.conf.json`: `"version": "../package.json"`.
- `release-please-config.json`: remove the `extra-files` entry from `packages["desktop-app"]`.
- `release-desktop-app.test.mjs`: replace the `0.0.0` assertion with a semver check; replace the extra-files assertion with the `../package.json` assertion.
- `release-please-config.json`: the desktop app's first release is **0.1.0** (operator, 2026-12-14). Add `"initial-version": "0.1.0"` and `"bump-minor-pre-major": true` to `packages["desktop-app"]`, so later `feat` commits go to 0.2.0 and so on, not 1.0.0. If the dry run in AC #5 does not show 0.1.0 with that, use `"release-as": "0.1.0"` instead and say in the PR body that it must be removed after the release.

## Acceptance Criteria

- [ ] #1 `cd desktop-app && pnpm tauri build --debug --no-bundle` (or the repo's existing desktop build command) still produces a binary whose reported version equals `desktop-app/package.json`'s; the PR body pastes the command and the version line.
- [ ] #2 Test: `node --test .github/workflows/__tests__/release-desktop-app.test.mjs` passes with the manifest at `0.0.0` and with it changed to `1.0.0` (run both; the PR body pastes both).
- [ ] #3 `pnpm format:check` passes on a copy of the release PR's file set: apply the release PR's version bumps locally (package.json, manifest) and run format check; nothing under `desktop-app/src-tauri/` is rewritten by release-please any more.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
- [ ] #5 A release-please dry run on this branch (`npx release-please release-pr --dry-run --repo-url ai-sdlc-framework/ai-sdlc --token "$(gh auth token)" --target-branch main`, or an equivalent dry run) proposes `desktop-app` **0.1.0**; the PR body pastes the line.

## Context

- **Knowledge store.** `cli-context query "release-please tauri version"` returned no entries on 2026-12-14.
- **Evidence:** release PR #3421, run 49228832532: Lint & Format job 152018842256 (`[warn] desktop-app/src-tauri/tauri.conf.json`), Build & Test job 152018842904 (`not ok 1 - is a tagged component in config and manifest`, `release-desktop-app.test.mjs:23`). The PR's diff of `tauri.conf.json` shows the `capabilities` array expanded by the updater.
- **Related:** AISDLC-1590 (added the desktop release component), DEC-0506 (unsigned macOS build).
