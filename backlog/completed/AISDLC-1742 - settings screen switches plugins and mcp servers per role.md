---
id: AISDLC-1742
title: 'feat(desktop-app): switch plugins and MCP servers per role in Settings'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - desktop-app
  - control-service
  - session-hierarchy
priority: medium
dependencies:
  - AISDLC-1737
  - AISDLC-1740
references:
  - desktop-app/src/views/ControlViews.tsx
  - control-contract/src/calls.ts
  - control-contract/src/version.ts
  - control-service/src/handlers.ts
  - docs/operations/control-service-runbook.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: AISDLC-1740 makes the choice possible with a command; the operator also wants to see and change it where the project is shown. 2. Deleted: no second store or rule; the app calls the functions behind `cli-hierarchy loadout`. 3. Simplified: one table with switches in the Settings view. 4. Accelerated: a change takes one click and no PR. 5. Automated: the screen says which sessions still run the old set.

**Change.**

1. Two calls in the control contract, one to read and one to write the loadout of a project, on the functions of AISDLC-1740. The contract version goes up by one minor.
2. A `Plugins and tool servers` section in Settings for the selected project: a row for each plugin and server, and one for account connectors, with a switch for each of planner, dispatch and executors. Each row says where the item comes from (project, user or plugin).
3. The `ai-sdlc` plugin and its server are shown as always on, with the reason: they hold the safety checks.
4. A change is saved at once. The screen then names the sessions still running the old set and offers `Restart now`, which restarts idle sessions and leaves busy ones until their task ends. Nothing restarts without that click.
5. A refused change shows the reason and puts the switch back. Credentials and server definitions are never sent to the app: names and origin only.

## Acceptance Criteria

- [x] #1 Each role's plugins, servers and connectors can be switched off and on in the app, and `cli-hierarchy loadout` shows the same state.
- [x] #2 A change made with the command appears in the open screen.
- [x] #3 The screen names sessions on the old set; `Restart now` restarts idle ones and never interrupts a busy one.
- [x] #4 The `ai-sdlc` plugin cannot be switched off in the app or through the call.
- [x] #5 A test proves that no response holds a server command, environment value, header or credential.
- [x] #6 Switches work with a keyboard and a screen reader and have text labels, not color alone; the PR has light and dark screenshots.
- [x] #7 An older app still works with the new service.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "yes, file the settings screen switches and the self-test fix". The need, same day: "we can configure them on and off as needed. it should be able to be changed quickly so that we don't have to wait for a PR cycle to change them."
- **Dependency on AISDLC-1737.** Order only: both change the contract and the views.
- **Knowledge store.** `cli-context query "desktop settings view plugins"` returned no entries on 2026-12-25.
- **Records.** AISDLC-1740 (configuration and command), RFC-0066 (control service and desktop app).

## Final Summary

Settings now has a `Plugins and tool servers` section per project (contract 1.14.0: `hierarchy.loadout`, `hierarchy.setLoadout`, and `loadout: true` on `hierarchy.restart`), built on the functions of `cli-hierarchy loadout`. Screenshots are in `desktop-app/docs/screenshots/loadout/`.
