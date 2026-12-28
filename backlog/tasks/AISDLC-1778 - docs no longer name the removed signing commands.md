---
id: AISDLC-1778
title: 'docs: pages no longer name the removed signing key command'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - docs
priority: low
dependencies: []
references:
  - docs/operations/init.md
  - docs/operations/remote-agents-readonly.md
  - docs/operations/agent-governance-reference.md
  - docs/whitepapers/proof-of-execution.md
---

## Description

**Problem.** `docs/operations/init.md` tells the reader to run `init-signing-key`. That command does not exist any more: attestation envelopes are not signed or verified (DEC-0284). `remote-agents-readonly.md`, `agent-governance-reference.md` and `proof-of-execution.md` name it too.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: signing was retired, so the step has no purpose. 2. Deleted: the instructions. 3. Simplified: one sentence says what the merge gate reads now. 4. Accelerated: new users skip a dead step. 5. Automated: nothing; a search in the PR body shows no live instruction is left.

- Remove the instruction from the three operations pages.
- In the white paper, mark the passage as historical and do not rewrite it.
- Check what `init --add attestation` writes today and correct its description to match.

## Acceptance Criteria

- [ ] #1 No page under `docs/operations/` tells a reader to run `init-signing-key`.
- [ ] #2 The white paper passage is marked as historical.
- [ ] #3 The description of `init --add attestation` matches the code, with the file and line in the PR body.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** DEC-0284, RFC-0061, AISDLC-1313.
