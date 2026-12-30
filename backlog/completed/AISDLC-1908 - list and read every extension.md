---
id: AISDLC-1908
title: 'feat(pipeline-cli): one command lists every extension a session of a project can load'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - hierarchy
  - rfc-0073
priority: medium
dependencies: []
assumes: [RFC-0073, RFC-0074]
references:
  - spec/rfcs/RFC-0073-extensions-manager.md
  - pipeline-cli/src/hierarchy/loadout.ts
  - pipeline-cli/src/hierarchy/loadout-view.ts
  - pipeline-cli/src/hierarchy/index.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/cli/hierarchy-loadout.ts
  - pipeline-cli/src/dor/secret-redact.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** What a Claude Code session loads comes from the project, the user folder and installed plugins. Nothing shows all of it, or says which file an item comes from.

**Cause.** `buildCatalogue` in `loadout.ts` reads plugins and MCP servers only. No code lists agents, skills, commands, hooks or rules.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: "what does this session load, and from where" has no answer today and is useful without any editing, so it goes first. 2. Deleted: a second store or a copy of the content; every call reads the files. 3. Simplified: one reader for all seven kinds, built on the existing catalogue. 4. Accelerated: the command and the desktop app use the same reader. 5. Automated: nothing.

- Add a reader (new file `pipeline-cli/src/hierarchy/extensions.ts`) with a list and a show function for plugins, agents, skills, commands, hooks, rules and MCP servers. Rules include `CLAUDE.md` files. Reuse `buildCatalogue` for plugins and servers.
- Each item has an id, kind, name, source (project, user or plugin), file, and the way it can be changed: draft pull request, user file, or read-only with the reason.
- Read-only covers plugin files, project files that git ignores, and an item whose real place is outside `~/.claude`. Ask git on each read whether a project file is tracked or ignored; keep no list of ignored names.
- Show every copy of a name. An item that a settings file switches off is marked `switched off`; every other item is marked `not known` until AISDLC-1909 adds tested rules.
- Show takes a kind and an item id, never a path. Paths are resolved through symlinks. Text has a size limit and passes through `redactSecrets`.
- A hook shows its own entry, never the rest of its settings file. An MCP server shows its name, transport, program and the names of its variables. Arguments, addresses, header values and variable values are left out.
- Add `cli-hierarchy extensions` and `cli-hierarchy extensions show <kind> <id>` (new file `pipeline-cli/src/cli/hierarchy-extensions.ts`), both with JSON output.

**Not in this task.** Any write, the service calls, the app view, and Codex extensions (RFC-0074).

## Acceptance Criteria

- [x] #1 A fixture with all seven kinds in the project, the user folder and a plugin gives every item with the right kind, source, file and route (test).
- [x] #2 A tracked project file has the pull request route; the same file, once ignored, is read-only with the reason (test).
- [x] #3 A user item that links outside `~/.claude` is read-only with the reason (test).
- [x] #4 Two items with one name are both listed, and a skill switched off in a settings file is marked `switched off` (test).
- [x] #5 No output of list or show holds a planted credential from an argument, address, header, variable or settings key (test).
- [x] #6 A path in place of an id, an unknown id and an unknown kind are refused (test).
- [x] #7 An unreadable or invalid file gives an item or a problem line that names the file and never quotes it; the other items are still listed (test).
- [x] #8 The commands write no file (test) and are described in `docs/operations/cli-hierarchy.md`.
- [x] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Authority.** RFC-0073, Phase 1, signed by the operator. Decisions: DEC-0744 (ignored project files are read-only), DEC-0745 (an item outside `~/.claude` is read-only), DEC-0747 (every copy is shown with one of four marks).
- **Pending review.** DEC-0744 is provisional until the security reviewer has checked the Phase 1 pull request. This task needs that reviewer: it reads files that can hold credentials. It adds no write, so it can be reverted.
- **State on main (2026-12-29).** `loadout.ts` and `loadout-view.ts` cover plugins and MCP servers. No general lister exists.
- **Related.** AISDLC-1740 and AISDLC-1742 built the loadout, which keeps the choice per role.

## Final Summary

## Summary

Fixed both round 1 findings. When run from a linked worktree, `cli-hierarchy extensions` now reads only the board project's settings files. `disableAllHooks` now marks plugin hooks as switched off. Tests cover both cases.

## Changes

- pipeline-cli/src/hierarchy/extensions.ts
- pipeline-cli/src/hierarchy/extensions.test.ts

## Design decisions

This was a resumed round, so the new commit is not pushed or rebased; the orchestrator pushes it. `pnpm build`, `cli-verify` (including lint, format check and dark-code check) passed with the fix in the tree. The patch coverage check in that run compared against the previous head c2afe659b, so the pre-push gate is the first to check coverage of the new commit. The dark-code check also reports that one baselined orchestrator module is now reachable; this change does not touch it. I left the uncommitted task status change in the backlog file and the untracked .ai-sdlc/reviews/aisdlc-1908.jsonl out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (19850 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
