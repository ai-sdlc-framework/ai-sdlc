---
id: AISDLC-1643
title: vscode-hierarchy terminals fail when node is only on the shell PATH (nvm)
status: Done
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
drift_status: flagged
drift_checked: '2026-12-24'
drift_log:
  - date: '2026-12-24'
    type: post-complete-change
    detail: >-
      Referenced file vscode-hierarchy/src/reconciler.ts was modified after task
      was completed
    resolution: flagged
  - date: '2026-12-24'
    type: post-complete-change
    detail: >-
      Referenced file vscode-hierarchy/src/extension.ts was modified after task
      was completed
    resolution: flagged
  - date: '2026-12-24'
    type: post-complete-change
    detail: >-
      Referenced file vscode-hierarchy/package.json was modified after task was
      completed
    resolution: flagged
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
- [x] #2 A bare `node` shellPath is never passed to createTerminal: node is resolved to an absolute path, or the command runs through the user's login shell
- [x] #3 A setting overrides the node path; an empty setting falls back to resolution
- [x] #4 When node cannot be resolved, the extension shows one error naming the setting, not a launch failure per terminal
- [x] #5 Unit tests cover the resolution order: setting, login-shell lookup, failure message
<!-- AC:END -->

## Final Summary

## Summary

The vscode-hierarchy extension now runs agent terminals with an absolute node path, taken from the new `aiSdlc.hierarchy.nodePath` setting or else the user's interactive login shell, and passes that shell's PATH to the terminals. If node cannot be resolved it shows one error naming the setting and opens no terminals. Draft PR #3694 is open.

## Changes

- vscode-hierarchy/src/node-resolve.ts
- vscode-hierarchy/src/node-resolve.test.ts
- vscode-hierarchy/src/reconciler.ts
- vscode-hierarchy/src/reconciler.test.ts
- vscode-hierarchy/src/extension.ts
- vscode-hierarchy/package.json
- docs/operations/cli-hierarchy.md

## Design decisions

AC 1 is implemented but not verified, so it is not listed as met: nobody has launched VS Code from the Dock with the packaged extension. The lookup did return the absolute nvm node when run against the real zsh, from a terminal rather than a Dock launch. The login shell's PATH is passed to the terminals because `cli-hierarchy attach` spawns `tmux` by name. The generated `.vscode/tasks.json` was left unchanged; it is a shell task, and I did not test that it resolves node from a Dock launch. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1643/backlog/tasks/ has an uncommitted status change (To Do to In Progress) that I did not make and left unstaged for finalize.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
