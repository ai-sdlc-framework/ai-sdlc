---
id: AISDLC-1944
title: 'feat(dogfood): soul drift is evaluated and filed as a decision'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0028
  - substrate
  - drift
priority: medium
dependencies: []
references:
  - spec/rfcs/RFC-0028-engineering-axis-substrate-enforcement.md
  - orchestrator/src/substrate/drift-composition.ts
  - orchestrator/src/substrate/drift-tui-surface.ts
  - orchestrator/src/sa-scoring/drift-monitor.ts
  - dogfood/src/cli-admit.ts
  - .ai-sdlc/dark-code-baseline.json
  - docs/operations/substrate-contract.md
assumes:
  - RFC-0028
---

## Description

**Problem.** RFC-0028 OQ-7.2 rule 2 says statistical drift surfaces to the operator. `composeDrift` is imported only by `drift-tui-surface.ts`, which has no importer since the terminal UI was deleted, and `detectSoulDrift` has no caller.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the runtime half of the pairing is approved and silent. 2. Deleted: `drift-tui-surface.ts`, its test and baseline entry. 3. Simplified: evaluate where the samples are written, the admission CLI. 4. Accelerated: both detectors exist. 5. Automated last: advisory only.

- After admission, evaluate drift per soul from `did_scoring_events` with the cold-start rule, and pass the result through `composeDrift`.
- File each request through the decision catalog, one open decision per soul; never change the exit code.
- Say in the runbook where it runs.

## Acceptance Criteria

- [ ] #1 Less than 30 days of samples files nothing and reports calibrating.
- [ ] #2 A fixture with three sustained breaching windows files one `soul-statistical-drift-detected` decision; a second run files none.
- [ ] #3 A failure in the detector does not change the admission result.
- [ ] #4 `pnpm dark-code:check` passes.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0028 OQ-7.2; completes AISDLC-454.
- Rows come from the Soul Alignment shadow run (AISDLC-1945); until then the detector reports calibrating.
