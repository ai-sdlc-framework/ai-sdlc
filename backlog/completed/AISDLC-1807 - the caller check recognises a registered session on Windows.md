---
id: AISDLC-1807
title: 'fix(pipeline-cli): the caller check recognises a registered session on Windows'
status: Done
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

- [x] #1 With a Windows process table fixture, a caller below the registered dispatch process is accepted (test).
- [x] #2 An unrelated caller, an executor, a wrong image name, a younger parent and a failed lookup are each refused (tests).
- [x] #3 The existing POSIX tests pass without changes.
- [x] #4 The parity test gives the same verdicts for the hook copy.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** GitHub issue #3613, whose reporter describes a local fix of this shape that completed a live tick. The operator approved native Windows support for the hierarchy on 2026-12-25 and named this issue.
- **Limit.** No Windows machine is available for tests here, so the evidence is fixtures. The PR must say this.
- **Related.** AISDLC-718 (parity test), GitHub issues #3607 and #3626.

## Final Summary

## Summary

The caller check now recognises a registered session on native Windows in both the TypeScript code and the hook copy. It reads one `Win32_Process` snapshot, refuses a parent younger than its child, and drops a trailing `.exe` on Windows only. The POSIX lookup is unchanged.

## Changes

- pipeline-cli/src/hierarchy/caller-identity.ts
- pipeline-cli/src/hierarchy/caller-identity.test.ts
- pipeline-cli/src/hierarchy/caller-identity.parity.test.ts
- ai-sdlc-plugin/hooks/lib/hierarchy-role.js
- ai-sdlc-plugin/hooks/context-budget.js

## Design decisions

No Windows machine was available, so the evidence is fixtures only and the PowerShell command has never run on Windows. The PR says so. `context-budget.js` also changed: it now reads the process tree only when a roster exists, so projects without one start no PowerShell. With a roster, each hook run that resolves a role on Windows pays for one PowerShell start. The draft PR is open. The backlog task file in the worktree has an uncommitted status change (To Do to In Progress) that I did not make, so I left it out of the commit and did not move the file to `backlog/completed/`.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29264 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
