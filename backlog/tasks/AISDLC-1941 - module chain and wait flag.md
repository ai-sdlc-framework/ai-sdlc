---
id: AISDLC-1941
title: 'feat(plugin): the hierarchy module logs the loaded module chain and executor-start loses --wait'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - plugin
  - pipeline-cli
  - hierarchy
  - rfc-0058
dependencies: []
assumes: [RFC-0058]
references:
  - spec/rfcs/RFC-0058-session-hierarchy-on-mods.md
  - ai-sdlc-plugin/hooks/hierarchy/register.tsx
  - ai-sdlc-plugin/mods/tests/register.test.ts
  - pipeline-cli/src/hierarchy/executor-start.ts
  - pipeline-cli/src/hierarchy/executor-start.test.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
priority: low
dispatchable: true
---

## Description

**Problem.** Two parts of RFC-0058 are not built. OQ-4 says the start line names the tier and the active guards, and that without module refusal the hierarchy logs the loaded module chain: nothing subscribes to `plugin.register`, and the line has only role, tier and identity. Phase 1 says `executor-start` loses `--wait`: it is still accepted when a module heartbeat exists, and no command or hook passes it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: both are resolved design. 2. Deleted: the unused flag and its two refusals. 3. Simplified: log only; no new allow list. 4 and 5: nothing further.

- Subscribe to `plugin.register` as the engine-written types of the floor version define it, pass every module through unchanged, and log its name. Check the event in those types first; if it does not exist there, stop and report.
- Add the active guards to the start line.
- Remove `executor-start --wait`; leave `cli-dispatch claim --wait` and `restart --wait` as they are.

## Acceptance Criteria

- [ ] #1 A plugin test shows that registered module names are logged and none is refused.
- [ ] #2 A plugin test shows the start line naming role, tier and guards.
- [ ] #3 A test shows that `executor-start --wait 5` is rejected as an unknown flag.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Source.** RFC-0058 OQ-4 and Implementation Plan phase 1. Product has signed; Design is not applicable.
- **Not in this task.** Refusing unknown modules on a managed install: the RFC does not say which modules are known.
