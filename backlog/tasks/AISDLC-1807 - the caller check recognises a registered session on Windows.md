---
id: AISDLC-1807
title: 'fix(pipeline-cli): the caller check recognises a registered session on Windows'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - hierarchy
  - windows
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/caller-identity.ts
  - pipeline-cli/src/hierarchy/caller-identity.test.ts
  - pipeline-cli/src/hierarchy/caller-identity.parity.test.ts
  - ai-sdlc-plugin/hooks/lib/hierarchy-role.js
---

## Description

**Problem.** GitHub issue #3613. `createSystemIdentity` in `caller-identity.ts` reads the parent and the command name of a process with POSIX `ps`. On native Windows both lookups fail, so the registered dispatch session is refused with "the calling session is not a running session in the roster". `isClaudeCommand` also does not accept `claude.exe`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the check stops a session from using dispatch commands by mistake, and stays. 2. Deleted: nothing. 3. Simplified: only the process lookup differs per platform; the rules are shared. 4. Accelerated: one process snapshot per check instead of one call per ancestor. 5. Automated: nothing new.

- On `win32`, take one lazy snapshot of process id, parent id, creation time and image name from `Win32_Process`.
- Refuse a parent link when the parent is younger than the child, because Windows reuses process ids.
- Remove one trailing `.exe` from the image name, on Windows only, before the existing command check.
- Give the hook copy in `hierarchy-role.js` the same result, and extend the parity test.
- Leave the roster, nearest ancestor and role rules as they are.

## Acceptance Criteria

- [ ] #1 With a Windows process table fixture, a caller below the registered dispatch process is accepted (test).
- [ ] #2 An unrelated caller, an executor, a wrong image name, a younger parent and a failed lookup are each refused (tests).
- [ ] #3 The existing POSIX tests pass without changes.
- [ ] #4 The parity test gives the same verdicts for the hook copy.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** GitHub issue #3613, whose reporter describes a local fix of this shape that completed a live tick. The operator approved native Windows support for the hierarchy on 2026-12-25 and named this issue.
- **Limit.** No Windows machine is available for tests here, so the evidence is fixtures. The PR must say this.
- **Related.** AISDLC-718 (parity test), GitHub issues #3607 and #3626.
