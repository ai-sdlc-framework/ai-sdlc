---
id: AISDLC-1911
title: 'feat(plugin): a hook refuses extension writes through the control service to every Claude session'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - plugin
  - governance
  - security
  - rfc-0073
priority: medium
dependencies: []
assumes: [RFC-0073]
references:
  - spec/rfcs/RFC-0073-extensions-manager.md
  - .ai-sdlc/decisions/evidence/DEC-0743.json
  - ai-sdlc-plugin/hooks/enforce-role-tools.js
  - ai-sdlc-plugin/hooks/enforce-role-tools.test.mjs
  - ai-sdlc-plugin/hooks/lib/role-tool-policy.js
  - docs/operations/control-service-runbook.md
---

## Description

**Problem.** RFC-0073 lets only a person change an extension. The control service cannot tell a person from an agent, and the present hook rule covers executors only.

**Cause.** `enforce-role-tools.js` returns before any rule when there is no roster or the role is not known. The rule `control-service-access` is a default of the executor role only.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator directed that an agent never uses these writes, so the refusal must not depend on a roster. 2. Deleted: a rule per role. 3. Simplified: one check before the roster lookup, on the existing service patterns. 4. Accelerated: it goes before the first write call, so the security reviewer can check it alone. 5. Automated: the hook runs on each tool call, as today.

- Refuse a tool call that both reaches the control service, by the patterns of `controlServiceAccessIn`, and names a call under `extensions.` other than `extensions.list` and `extensions.show`. A later write call is then covered without a change here.
- Run this check before `findRoster`, for every session, with or without a role. No setting in `.ai-sdlc/agent-role.yaml` can switch it off.
- The refusal says that only a person in the app may make this change.
- Planner and dispatch keep all other access to the service. The executor rule is unchanged.
- Keep the check cheap: no process is started and no file is read for it.

## Acceptance Criteria

- [x] #1 A made-up `extensions.save` call to the service is refused for a session without a roster, with an unknown role, and as planner, dispatch and executor (test).
- [x] #2 `extensions.list`, `extensions.show` and the other calls of the planner and dispatch are still allowed (test).
- [x] #3 A command that names `extensions.save` without reaching the service, such as a search or a commit message, is allowed (test).
- [x] #4 A policy file that lists no rules does not remove the check (test).
- [x] #5 The runbook states the rule and its limit: a call hidden in a script file is not seen.
- [x] #6 `node --test` passes for the hook files, and `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0073, resolution of OQ-1 (DEC-0743), signed by the operator. It tightens a control and loosens none.
- **Pending review.** DEC-0743 is provisional until the security reviewer has checked this wider rule. This pull request is what that reviewer checks. It is easy to undo, stores nothing and reads no credential. No write call exists yet.
- **Limit, accepted in DEC-0743.** An agent with a shell can already change the same files without the service. The rule is a refusal, not a wall.
- **Order.** The RFC puts the rule in Phase 2. It comes first here because the project-file calls of AISDLC-1912 need it too. AISDLC-1824 edits the same policy module for `settings.propose`; the two rules stay separate.

## Final Summary

## Summary

A command that reaches the control service and names an extension write (any `extensions.` call other than `list` and `show`) is now refused to every session. The check runs before the roster lookup and outside the policy file, and the runbook states the rule and its limit. Draft PR opened.

## Changes

- ai-sdlc-plugin/hooks/enforce-role-tools.js
- ai-sdlc-plugin/hooks/enforce-role-tools.test.mjs
- ai-sdlc-plugin/hooks/lib/role-tool-policy.js
- codex-plugin/hooks/enforce-role-tools.js
- codex-plugin/hooks/lib/role-tool-policy.js
- docs/operations/control-service-runbook.md

## Design decisions

Build, test and lint passed in cli-verify. Its format:check step failed, so I ran pnpm format, regenerated the Codex plugin copy, and then format:check and the 42 role-tool hook tests passed. The full verify was not repeated after that formatting change or after the rebase onto origin/main. The task file in the worktree (/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1911/backlog/tasks/AISDLC-1911 - refuse extension writes to claude sessions.md) has an uncommitted status change to In Progress that was there before my work; I did not commit it or move it to completed. For review: the extension write calls do not exist yet, so a later read call other than list and show must be added to the allowed names. A call hidden in a script file or built at run time is not seen. A command outside the search or commit list that names both the service and a write, such as gh pr create with an inline body, is refused. DEC-0743 is provisional until the security reviewer has checked the wider rule.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4395 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
