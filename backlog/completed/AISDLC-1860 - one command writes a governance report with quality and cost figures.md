---
id: AISDLC-1860
title: 'feat(orchestrator): one command writes a governance report with quality and cost figures'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - orchestrator
  - governance-report
  - rfc-0033
priority: medium
dependencies: []
assumes:
  - RFC-0033
references:
  - spec/rfcs/RFC-0033-governance-reporting-layer.md
  - pipeline-cli/src/dor/calibration-log.ts
  - pipeline-cli/src/usage/windows.ts
  - pipeline-cli/src/cli/compliance-audit.ts
  - pipeline-cli/src/cli/reviews.ts
  - orchestrator/src/cli/index.ts
  - orchestrator/src/index.ts
---

## Description

**Problem.** Each stage writes its own telemetry. A summary of a week or a quarter has to be put together by hand, and a source that stopped recording is easy to miss.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: DEC-0611, DEC-0612 and DEC-0614 narrowed it. 2. Deleted: burst requests (DEC-0605), cross-project rollups, signing keys, and a scheduler of its own. 3. Simplified: one read-only function with one reader per source, and one command. 4. Accelerated: reuse the period parsing and hashing of the compliance audit. 5. Automated last: the report runs on demand; a schedule can call the command later.

- **Resource.** New schema `spec/schemas/governance-report.v1.schema.json` following RFC section 5.1, with `spec.project`, `spec.formatVersion`, `spec.period`, start and end, sections, and `status.generatedAt`, `status.contentHash`, `status.sources` and `status.outputPath`.
- **Generator.** New folder `orchestrator/src/governance-report/`. It reads and never writes to any source. No model is called.
- **Sources (DEC-0612).** One row per source: name, newest record time, record count and `present`, `empty` or `missing`. The report is still produced, and a figure from a missing source reads `no data`, never 0.
- **Quality (section 6.3).** From the readiness calibration log and recorded review overrides.
- **Cost (section 6.2).** From the usage ledger. `burstRequests` is left out. A figure with no recorded source reads `no data`.
- **Command.** `ai-sdlc governance-report --period ... --sections ...` writes JSON and markdown under `$ARTIFACTS_DIR/_governance/`. Periods are weekly, sprint, quarterly and annual.
- **Fingerprint (DEC-0614).** `contentHash` covers the report body without `generatedAt` and output paths, so the same inputs give the same hash. Quarterly and annual runs also write a copy into `.ai-sdlc/governance-reports/` for a pull request, and `governance-report compare <a> <b>` says whether two copies match.

## Acceptance Criteria

- [x] #1 A test shows that a generated report validates against the schema and names the project and format version.
- [x] #2 A test shows that a missing source gives `state: missing` and `no data` in both formats, and an empty source gives `state: empty`.
- [x] #3 A test shows that two runs over the same fixtures give the same `contentHash`, and a changed record changes it.
- [x] #4 A test shows the quality and cost figures for a fixture with records inside and outside the period.
- [x] #5 A test shows that no source file changes during a run.
- [x] #6 A test shows that quarterly and annual runs write the committed copy, weekly and sprint runs do not, and `compare` reports an edited copy as different.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0033, approved by the operator on 2026-12-28.
- **Review pending.** DEC-0610 to DEC-0614 are provisional until Alexander Kline (Product Authority) confirms. The report is read-only output and is easy to change.
- **Public repository.** A committed copy is public here. It holds aggregate figures only and no names of people or customers.

## Final Summary

## Summary

Added `ai-sdlc governance-report` and `governance-report compare`, a read-only report with quality and cost figures, a row per source, a content hash and a schema. Draft PR #4417 is open.

## Changes

- .prettierignore
- docs/operations/governance-report.md
- orchestrator/src/cli/commands/governance-report.ts
- orchestrator/src/cli/index.ts
- orchestrator/src/governance-report/cost.ts
- orchestrator/src/governance-report/generate.ts
- orchestrator/src/governance-report/governance-report.test.ts
- orchestrator/src/governance-report/index.ts
- orchestrator/src/governance-report/output.ts
- orchestrator/src/governance-report/period.ts
- orchestrator/src/governance-report/quality.ts
- orchestrator/src/governance-report/sources.ts
- orchestrator/src/governance-report/types.ts
- orchestrator/src/index.ts
- pipeline-cli/package.json
- pipeline-cli/src/cli/compliance-audit.ts
- pipeline-cli/src/governance-inputs.ts
- pipeline-cli/src/index.ts
- reference/src/core/generated-schemas.ts
- spec/schemas/governance-report.v1.schema.json

## Design decisions

Nothing in the repository records review overrides. The report reads $ARTIFACTS_DIR/_reviews/overrides.jsonl ({ts, taskId} per line), so reviewerOverrideRate reads 'no data' until something writes that file. postShipDefectsAttributed, meanERCostEffortAtAdmission and tierRecommendation also have no recorded source. Cost figures cover the whole subscription, not only this project.

Verification: cli-verify exited 1 on the dark-code gate for pipeline-cli/src/governance-inputs.ts, after the workspace and gate tests had passed. I fixed it by exporting the module from the pipeline-cli barrel. I did not rerun the full cli-verify because it had queued about an hour for a slot; dark-code, parity, git-env hygiene, lint, format, the focused tests and the pre-push patch coverage gate (412/412 lines) passed. `pnpm typecheck`, which is not in the verify list, fails with 'tsc not found' in ai-sdlc-plugin/mods.

The backlog task file in the worktree still has an uncommitted status change to In Progress that I did not make; I left it out of the commit, so the move to backlog/completed/ is not in this PR.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (21861 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
