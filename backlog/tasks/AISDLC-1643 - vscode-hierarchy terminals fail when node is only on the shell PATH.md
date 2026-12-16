---
id: AISDLC-1643
title: vscode-hierarchy terminals fail when node is only on the shell PATH (nvm)
status: In Progress
priority: medium
created_date: '2026-12-16 16:15'
updated_date: '2026-12-16 16:15'
assignee: []
labels:
  - vscode-hierarchy
  - hierarchy
  - bug
dependencies: []
references:
  - vscode-hierarchy/src/reconciler.ts
  - vscode-hierarchy/src/extension.ts
  - vscode-hierarchy/package.json
---

## Problem

The `vscode-hierarchy` extension opens each agent terminal with `shellPath: 'node'` (`vscode-hierarchy/src/reconciler.ts:111`, `command: this.options.node ?? 'node'`; `extension.ts` never sets `node` and no setting exposes it). When node is installed only through nvm (e.g. `~/.nvm/versions/node/v22.23.2/bin/node`) and VS Code is launched from the Dock/Finder, the extension host PATH does not contain it and every terminal fails with:

> The terminal process failed to launch: Path to shell executable "node" does not exist.

The generated `.vscode/tasks.json` (`cli-hierarchy up`) uses the same `"command": "node"`; as a shell task it resolves through the user shell, so check it but it may already work.

## Fix direction

Resolve node to an absolute path before creating the terminal, or launch through the user's login shell (`$SHELL -lc 'node <bin> attach <name>'`) so nvm/asdf/volta PATH setup applies. Expose a node-path setting as an override. When node cannot be resolved, show one actionable message instead of a launch failure per agent.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 With node available only via nvm and VS Code launched from the Dock, the extension opens one working terminal per roster agent
- [ ] #2 A bare `node` shellPath is never passed to createTerminal: node is resolved to an absolute path, or the command runs through the user's login shell
- [ ] #3 A setting overrides the node path; an empty setting falls back to resolution
- [ ] #4 When node cannot be resolved, the extension shows one error naming the setting, not a launch failure per terminal
- [ ] #5 Unit tests cover the resolution order: setting, login-shell lookup, failure message
<!-- AC:END -->
