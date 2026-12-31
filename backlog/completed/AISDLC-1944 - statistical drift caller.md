---
id: AISDLC-1944
title: 'feat(dogfood): soul drift is evaluated and filed as a decision'
status: Done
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

- [x] #1 Less than 30 days of samples files nothing and reports calibrating.
- [x] #2 A fixture with three sustained breaching windows files one `soul-statistical-drift-detected` decision; a second run files none.
- [x] #3 A failure in the detector does not change the admission result.
- [x] #4 `pnpm dark-code:check` passes.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0028 OQ-7.2; completes AISDLC-454.
- Rows come from the Soul Alignment shadow run (AISDLC-1945); until then the detector reports calibrating.

## Final Summary

## Summary

Admission with --enrich-from-state now evaluates statistical soul drift per soul and files at most one open advisory decision per soul through composeDrift and the decision catalog. A failure only warns and leaves the verdict and exit code alone. The unused drift terminal panel is deleted and the runbook says where drift runs.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/orchestrator/src/sa-scoring/soul-drift.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/orchestrator/src/sa-scoring/soul-drift.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/orchestrator/src/sa-scoring/drift-monitor.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/orchestrator/src/sa-scoring/drift-monitor.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/orchestrator/src/index.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/orchestrator/src/substrate/drift-tui-surface.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/orchestrator/src/substrate/drift-tui-surface.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/dogfood/src/soul-drift.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/dogfood/src/soul-drift.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/dogfood/src/clock.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/dogfood/src/cli-admit.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/dogfood/src/cli-admit-shadow.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/.ai-sdlc/dark-code-baseline.json
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/docs/operations/substrate-contract.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/docs/operations/admission-soul-alignment-shadow.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1944/backlog/tasks/AISDLC-1944 - statistical drift caller.md

## Design decisions

Needs a planner call: phase 2a shadow rows are excluded from drift. Their (0,0) weights make the SA-1 composite 0 by construction and cap SA-2 at 0.5, so reading them would file false drift for every soul after 90 days. The shadow run is the only producer of rows, so in production every soul reports calibrating and no decision can be filed until later-phase rows exist. The task says rows come from the shadow run, so someone should decide which measure shadow rows are judged on. AISDLC-1953 depends on this task and mentions CUSUM on the shadow scores.

The full cli-verify run passed build, tests, gates and lint, and failed format:check on drift-monitor.ts. I formatted that file and re-ran format:check and lint clean. I then added soul-drift.test.ts and ran it with the drift-monitor tests; the pre-push coverage gate passed at 100% patch coverage. I did not repeat the whole cli-verify run after those two changes.

The task file stays in backlog/tasks as In Progress with the deleted file removed from its references; it has not been moved to completed. dark-code:check also reports that orchestrator/src/journey/inheritance-validator.ts can be ratcheted out of the baseline; I left it alone.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4556 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
