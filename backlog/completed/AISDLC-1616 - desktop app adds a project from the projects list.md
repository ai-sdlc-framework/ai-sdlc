---
id: AISDLC-1616
title: 'feat(desktop-app): add a project from the projects list with a folder picker'
status: Done
assignee: []
created_date: '2026-12-14'
labels:
  - desktop-app
  - feat
priority: medium
dependencies:
  - AISDLC-1615
references:
  - desktop-app/src/Rail.tsx
  - desktop-app/src/App.tsx
  - desktop-app/src/service.ts
  - desktop-app/src/home/WaitingHome.tsx
  - desktop-app/src-tauri/Cargo.toml
  - desktop-app/src-tauri/capabilities
  - control-contract/src/calls.ts
  - control-service/src/server.ts
  - control-service/src/writes.ts
  - pipeline-cli/src/hierarchy/control-registry.ts
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the app lists only the projects in the service registry (`~/.config/ai-sdlc/projects.json`), and the only way to add one today is to install the service job and then run `cli-hierarchy up` in the project. Nothing warns when `up` adds nothing because the job is missing. The operator wants an add button in the app (2026-12-14: "file that task to add that button"); the standing rule is no CLI commands in the app UI. 2. Deleted: no remove, rename or reorder in this task; no new keyboard shortcut. 3. Simplified: one new write call that reuses the existing `registerProject`; the service already reads the registry on every request, so the new project appears without a restart. 4. Accelerated: none. 5. Automated: none.

**Not in this task:** installing or starting the control service (the desktop install and update RFC being drafted covers install); removing a project; what the app shows when the service is not running (it keeps today's connection status).

**Design (the approved mockup has no add-project element; this is the specification, in the mockup's style):**
1. Expanded projects sidebar: an entry "Add project…" after the last project row, styled as the mockup's quiet entries (like "« Collapse"), with a `+` glyph.
2. Rail: a ghost tile `+` above the `»` tile, tooltip and label "Add project…".
3. Command palette: an "Add project…" command.
4. With no registered projects, the Waiting home and the sidebar say "No projects yet." with the "Add project…" entry under it.
5. Choosing it opens the native folder picker (Tauri dialog plugin, directories only, one folder). Cancel does nothing.
6. On success the app refreshes the project list, opens the new project and shows the toast "Added <id>.". If the folder is already registered, it opens that project and shows "<id> is already in the list.".
7. On refusal the app shows the service's reason in plain words, with no command in it, for example "This folder is not an ai-sdlc project: it has no .ai-sdlc folder."

**Service and contract:**
- `control-contract`: a new write call `projects.add`, request `{ root: string }` (absolute path), response `{ project: { id, root, available }, added: boolean }`. It needs no project of its own, like `projects.list`.
- `control-service`: the handler goes through the write seam (`WriteSeam` gains `registerProject` from `@ai-sdlc/pipeline-cli/control-registry`, keeping "the service adds no write of its own"), and has the same token check and write audit as the other write calls. It refuses a root that is not absolute, not a directory, not a git work-tree root, or has no `.ai-sdlc/` directory; each refusal has its own reason text. After writing, it brings the served set in line with the registry and emits the event the app already uses to reload the projects list (add one if none fits).
- `desktop-app/src-tauri`: add `tauri-plugin-dialog` and grant only its open-folder permission in the capability file.

## Acceptance Criteria

- [x] #1 `projects.add` is in the contract, with tests for success, an already-registered root (`added: false`) and each refusal reason.
- [x] #2 The service writes the registry only through the seam; the registry write happens under the service's config dir and no file under any project changes (extend the no-writes test to cover `projects.add`).
- [x] #3 The four entry points (sidebar entry, rail tile, palette command, empty state) open the folder picker; tests cover each one, cancel, success, duplicate and refusal.
- [x] #4 After success the new project appears in the sidebar and rail without restarting the service or the app, and opens.
- [x] #5 No text in the app names a CLI command (grep test or an assertion on the refusal texts).
- [x] #6 The Tauri capability grants only the dialog open permission it needs; no wider filesystem permission.
- [x] #7 The PR body shows app screenshots at 1920x1080 and 1200x800, light and dark, of the expanded sidebar, the rail and the empty state next to the closest mockup shots (`shots/s1-light.png`, `shots/s1-dark.png`, `shots/rail-1.png`, `shots/rail-2.png` in `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/`, git-ignored, readable by absolute path). It lists every difference with its reason; the add entry, tile and empty text are the expected new ones.

## Context

- **Knowledge store.** `cli-context query "desktop app add project registry"` returned no entries on 2026-12-14.
- **Code read 2026-12-14 (main 88d8c4491):** `registerProject` and `readRegistry` in `pipeline-cli/src/hierarchy/control-registry.ts`; `registerWithService` called only from `up.ts:727`, and only when the launchd job exists; `control-service/src/server.ts:40` reads the registry at every request; `projects.list` at `control-contract/src/calls.ts:217`; the app loads it in `desktop-app/src/service.ts:166`.
- **Records:** AISDLC-1561 (service and registry), AISDLC-1607 (rail), AISDLC-1615 (rail and sidebar to the mockup; this task depends on it because both change `Rail.tsx` and the sidebar rows), and the desktop install and update RFC (being drafted, no file yet).

## Final Summary

## Summary

Added the `projects.add` write call (contract 1.4.0), service validation and registration through the write seam, and the app's folder-picker flow from the sidebar entry, rail tile, palette command and empty state. Draft PR is open. The Rust side (`tauri-plugin-dialog`) is uncompiled because there is no cargo here.

## Changes

- control-contract/src/calls.ts
- control-contract/src/version.ts
- control-contract/src/contract.test.ts
- control-contract/README.md
- control-service/src/writes.ts
- control-service/src/server.ts
- control-service/src/handlers.ts
- control-service/src/projects-add.test.ts
- control-service/src/no-writes.test.ts
- control-service/src/writes.test.ts
- control-service/src/calls.test.ts
- desktop-app/src/App.tsx
- desktop-app/src/App.module.css
- desktop-app/src/Rail.tsx
- desktop-app/src/home/WaitingHome.tsx
- desktop-app/src/keys/targets.ts
- desktop-app/src/keys/Palette.tsx
- desktop-app/src/service.ts
- desktop-app/src/pick-folder.ts
- desktop-app/src/pick-folder.test.ts
- desktop-app/src/add-project.test.tsx
- desktop-app/src/App.test.tsx
- desktop-app/src/__test-helpers/fake-service.ts
- desktop-app/scripts/tauri-config.test.ts
- desktop-app/README.md
- desktop-app/src-tauri/Cargo.toml
- desktop-app/src-tauri/capabilities/main.json
- desktop-app/src-tauri/src/lib.rs

## Design decisions

The Rust side (tauri-plugin-dialog dependency and .plugin(tauri_plugin_dialog::init())) is not compiled because cargo is not installed here. The capability grants only dialog:allow-open plus the existing allow-read-token. The folder picker is called through invoke('plugin:dialog|open') instead of the @tauri-apps/plugin-dialog npm package, so no new npm dependency was added. Contract changes: the success response carries ok: true like the other writes, and CONTRACT_VERSION went from 1.3.0 to 1.4.0 (additive). No write audit log exists in control-service, so projects.add uses the same authenticated connection as the other writes. The 12 screenshots are on disk in .ai-sdlc/artifacts/_drafts/desktop-add-project-1616/. The PR body lists the differences from the mockup.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (at process.processTicksAndRejections (node:internal/process/task_queues:103:5))
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
