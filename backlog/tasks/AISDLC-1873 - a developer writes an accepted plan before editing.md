---
id: AISDLC-1873
title: 'feat(plugin): a developer writes an accepted plan before editing'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - plugin
  - pipeline-cli
  - rfc-0055
priority: medium
dependencies:
  - AISDLC-1870
assumes: [RFC-0055]
references:
  - spec/rfcs/RFC-0055-agent-evals-and-plan-gate.md
  - ai-sdlc-plugin/.claude-plugin/plugin.json
  - ai-sdlc-plugin/hooks/enforce-blocked-actions.js
  - ai-sdlc-plugin/hooks/lib/prompt-rules.js
  - ai-sdlc-plugin/agents/developer.md
  - spec/schemas/agent-role.schema.json
  - .ai-sdlc/agent-role.yaml
  - pipeline-cli/src/steps/05-build-dev-prompt.ts
  - pipeline-cli/src/steps/11-push-and-pr.ts
---

## Description

**Problem.** The developer plan is one progress line that nothing reads. Nothing records what the agent said it would change before it changed it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: prompts alone are advisory, so a hook is needed. 2. Deleted: human plan review and the old patch-id exclusion lists of OQ-5, which left with attestation signing. 3. Simplified: fixed headings, one sentinel file, one hook. 4. Accelerated: the first rung is pure code. 5. Automated last: `report` mode, nothing is blocked in this repository.

- Plan at `.ai-sdlc/plans/<task-id>.md` with `## Approach`, `## Files`, `## Tests`, `## Risks`, `## Out of scope`, committed in the PR.
- `cli-plan accept`, rung 1: headings present; `## Files` non-empty, each path existing or under a directory named in `references`; file count within the budget; every AC id under `## Tests`. A pass writes `.accepted` with `by: deterministic`.
- `enforce-plan-gate.js` on Write, Edit and MultiEdit in a task worktree: the plan file is always writable; other paths need the sentinel. No-op without `.active-task` or with `planGate: off`. In `report` mode it logs would-block events and allows.
- `spec.build.planGate: off | report | enforce`; `report` here, `off` for adopters. A developer cannot write the sentinel directly.
- One prompt rule in `prompt-rules.js`; developer step 1 and Step 5 name the plan path and command; Step 11 adds the first line of `## Approach` and the file count to the PR body.

## Acceptance Criteria

- [ ] #1 `node --test` covers the hook in all three modes, outside a worktree, and a direct write of the sentinel.
- [ ] #2 Each rung 1 check has a passing and a failing test.
- [ ] #3 With no `spec.build` key behaviour is unchanged (test).
- [ ] #4 The PR body summary is present when a plan exists and absent otherwise (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0055, all eight open questions resolved 2026-11-01; approved by the operator on 2026-12-28. Product signed 2026-11-24 with two conditions on the later enforce decision (golden-case delta with the plan required against optional; a retirement criterion).
- **State on main (2026-12-28).** No `evals/` directory, `cli-evals`, plan artifact or plan hook exists.
- Flipping to `enforce` is a later decision record after 50 tasks in `report` mode, not part of this task.
