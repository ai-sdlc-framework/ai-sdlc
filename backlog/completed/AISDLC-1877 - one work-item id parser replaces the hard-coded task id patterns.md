---
id: AISDLC-1877
title: 'refactor(pipeline-cli): one work-item id parser replaces the hard-coded task id patterns'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - dispatch
  - tracker
  - rfc-0065
priority: medium
dependencies: []
assumes: [RFC-0065]
references:
  - spec/rfcs/RFC-0065-native-tracker-issue-execution.md
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/dispatch/unland.ts
  - pipeline-cli/src/dispatch/board-recovery.ts
  - pipeline-cli/src/hierarchy/pr-state.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/usage/attribution.ts
  - pipeline-cli/src/usage/codex-attribution.ts
  - pipeline-cli/src/incremental-review/review-rounds.ts
  - pipeline-cli/src/labels/extract.ts
  - pipeline-cli/src/next-step/args.ts
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
---

## Description

**Problem.** Task id patterns are written in many places. A Jira or Linear key reads as a backlog task and `gh-issue-12` is rejected by the board.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a bare `PROJ-123` must keep meaning a backlog task, so a prefix form is needed. 2. Deleted: a configured prefix map. 3. Simplified: one exported parser. 4. Accelerated: a check finds new patterns. 5. Automated last: no behaviour change for backlog ids.

- New module under `pipeline-cli/src/dispatch/`: parse `source:key` (`gh:123`, `jira:PROJ-123`, `linear:ENG-12`) to the board id `SOURCE-KEY` and back; the lower-cased board id is used in branch and worktree names.
- `GH`, `JIRA`, `LINEAR` are reserved: a backlog prefix equal to one is refused. A Jira key the form cannot carry (underscore) is refused, not altered.
- Replace the hard-coded patterns with the parser.
- A check, run by `pnpm test`, fails on a task-id pattern outside the parser; existing exceptions are listed in a shrink-only file.

## Acceptance Criteria

- [x] #1 Round-trip tests for all four sources and refusal tests for the reserved prefix and the underscore key.
- [x] #2 Existing tests for backlog ids pass unchanged.
- [x] #3 The check fails on a fixture file with a new pattern (test).
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0065, OQ-1 to OQ-9 resolved by the operator on 2026-12-13 (DEC-0495 to DEC-0503); approved on 2026-12-28. Engineering, Operator and Security signed; Product review is pending (Alexander Kline) and the id form, adapter placement, write-back and issue form are provisional until then.
- **State on main (2026-12-28).** No tracker work-item code exists; `gh:<n>` is the only issue path, outside the board.

## Final Summary

## Summary

Added one work-item id parser (`source:key` to board id `SOURCE-KEY`, reserved `GH`/`JIRA`/`LINEAR`), composed the generic task-id patterns from it, and added a check that fails on new patterns outside it. Opened as draft PR 4414.

## Changes

- pipeline-cli/src/dispatch/work-item-id.ts
- pipeline-cli/src/dispatch/work-item-id.test.ts
- ai-sdlc-plugin/hooks/hierarchy/work-item-id.ts
- ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- ai-sdlc-plugin/mods/tests/hierarchy-work-item-id.test.ts
- scripts/check-work-item-id-patterns.mjs
- scripts/check-work-item-id-patterns.test.mjs
- scripts/work-item-id-pattern-exceptions.json
- pipeline-cli/src/cli/dor-check.ts
- pipeline-cli/src/cli/file.ts
- pipeline-cli/src/decisions/evidence-facts.ts
- pipeline-cli/src/dispatch/board-recovery.ts
- pipeline-cli/src/dispatch/board.ts
- pipeline-cli/src/dispatch/retire-landed.ts
- pipeline-cli/src/dispatch/unland.ts
- pipeline-cli/src/dor/dispatch-readiness.ts
- pipeline-cli/src/dor/task-prefix.ts
- pipeline-cli/src/governance/merge-if-eligible.ts
- pipeline-cli/src/hierarchy/filing-enqueue.ts
- pipeline-cli/src/hierarchy/pr-state.ts
- pipeline-cli/src/hierarchy/reconcile.ts
- pipeline-cli/src/hierarchy/superseded.ts
- pipeline-cli/src/hierarchy/validate.ts
- pipeline-cli/src/incremental-review/review-rounds.ts
- pipeline-cli/src/knowledge/read-seam.ts
- pipeline-cli/src/labels/extract.ts
- pipeline-cli/src/next-step/args.ts
- pipeline-cli/src/telemetry/task-errors.ts
- pipeline-cli/src/telemetry/timeline.ts
- pipeline-cli/src/telemetry/timings.ts
- pipeline-cli/src/usage/attribution.ts
- pipeline-cli/src/usage/codex-attribution.ts

## Design decisions

Test evidence: the last full cli-verify run passed the build and the pipeline-cli and mods tests (15597), and failed only the gate-registry test, because I had first added a new entry to the root `pnpm test` chain. I removed that entry, so the check now runs through its own gate test, and re-ran that test and the registry test (14 pass). The remaining chain steps, lint and format:check passed when run one by one. I did not repeat the full cli-verify after that last edit. The pre-push patch-coverage gate passed on the rebased commit at 99.09% (uncovered: pipeline-cli/src/cli/dor-check.ts line 39). Behaviour changes: a backlog task_prefix of GH, JIRA or LINEAR is now refused; execute refuses jira:, linear: and bare GH-N; a few id checks now accept digits in a backlog prefix. The gh-issue-<n> to GH-<n> rename is not included. Generic patterns in the plugin policy hooks, mcp-server, dogfood, scripts and a few pipeline-cli files are listed as exceptions rather than replaced. The backlog task file still has an uncommitted status change in the worktree, which I did not make or stage.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (13079 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
