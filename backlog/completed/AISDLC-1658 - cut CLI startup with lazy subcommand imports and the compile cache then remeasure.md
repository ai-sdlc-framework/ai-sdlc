---
id: AISDLC-1658
title: 'perf(pipeline-cli): cut CLI startup with lazy subcommand imports and the compile cache, then remeasure (DEC-0439)'
status: Done
assignee: []
created_date: '2026-12-17'
labels:
  - pipeline-cli
  - performance
priority: low
dependencies: []
references:
  - pipeline-cli/bin
  - pipeline-cli/src/cli
  - scripts/measure-process-load.mjs
  - docs/operations/process-load-measurement-2026-11.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: DEC-0439 (answered `opt-a` by the planner, 2026-12-16) chose no rewrite and a task to cut node CLI startup in the current stack, then measure again. The AISDLC-1441 report measured `node pipeline-cli/bin/cli-decisions.mjs --help` at 240.9 ms wall and 299 ms CPU (median of 20), against 25.8 ms for bare `node -e 0`; the ceiling for a faster-starting CLI is about 5% of machine CPU during a drain, most of it our own module loading. The requirement stands. 2. Deleted: top-level imports a subcommand does not use. 3. Simplified: each `bin/cli-*.mjs` entry loads only the module of the subcommand it runs. 4. Accelerated: node's compile cache (`module.enableCompileCache()`, node 22.1+) for the entries. 5. Automated: the remeasure through `scripts/measure-process-load.mjs`.

**Change.**

1. Measure first: run the report's startup benchmark for `cli-decisions --help`, `cli-hierarchy --help` and `cli-hierarchy orient` on main and record the baseline in the PR body.
2. Make subcommand modules load on demand (dynamic `import()` inside the subcommand handler) in the CLI entries with the most spawns per the report, starting with `cli-hierarchy`, `cli-decisions` and `cli-dispatch`.
3. Enable the compile cache in the bin entries, with the cache directory under the OS temp or node default, never the repo.
4. Remeasure the same three cases and add the before/after table to `docs/operations/process-load-measurement-2026-11.md`.
5. If `--help` stays above about 150 ms, say so in the PR body: DEC-0439 names that as the point where a compiled rewrite comes back for decision.

## Acceptance Criteria

- [x] #1 PR body has the baseline and after numbers (median of 20) for the three cases.
- [x] #2 The report doc has the before/after table.
- [x] #3 All CLI tests pass with no change in output for every subcommand.
- [x] #4 A test or lint rule fails if a top-level static import of a subcommand module is added back to a changed entry.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "CLI startup"` checked on 2026-12-17; no entries cited.
- **Records.** DEC-0439 (answer `opt-a`), AISDLC-1441 and its report `docs/operations/process-load-measurement-2026-11.md`.
- **Operator, 2026-12-17:** approved this title.

## Final Summary

## Summary

Rebased AISDLC-1658 onto origin/main (9333a4f3e, #3752) and resolved the `decisions.ts` conflict, keeping both the lazy subcommand imports and the new `evidence attach` subcommand. Nothing was pushed; draft PR #3742 already exists and the pipeline pushes.

## Changes

- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/decisions-record.ts

## Design decisions

Conflict resolution: the `evidence attach` handler is now async and loads `file.js`, `clock.js` and `decisions-record.js` with `await import()` inside the handler. `loadAndCheckLedger` comes from the already-static `evidence-ledger` import. The `requireOpen` parameter that #3752 added to the inline `recordEvents` moved into `decisions-record.ts`. The `lazy-imports.test.ts` allowlist did not need to change.

Head is 874517e1a (the review ledger commit), on top of the perf commit 66b76daf3. The earlier review ledger predates this conflict resolution. The branch needs a force-with-lease push.

I did not rerun the startup benchmark in this round, so the before/after numbers in the PR body and report doc are from before the rebase.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
