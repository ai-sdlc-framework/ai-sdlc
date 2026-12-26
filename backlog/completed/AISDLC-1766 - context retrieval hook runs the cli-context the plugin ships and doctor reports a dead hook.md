---
id: AISDLC-1766
title: 'fix(plugin): the context retrieval hook runs the cli-context the plugin ships, and doctor reports a hook that only fails'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - ai-sdlc-plugin
  - orchestrator
  - knowledge
  - bug
priority: high
dependencies: []
references:
  - ai-sdlc-plugin/hooks/lib/context-surface.js
  - ai-sdlc-plugin/hooks/lib/cli-command.js
  - ai-sdlc-plugin/hooks/context-surface.test.mjs
  - orchestrator/src/cli/commands/doctor-checks.ts
  - orchestrator/src/cli/commands/doctor-checks.test.ts
  - docs/operations/doctor.md
---

## Description

**Problem.** In an adopter checkout the context retrieval hook never returns an entry. An adopter session reported on 2026-12-26 that all 4715 load rows its checkout wrote since 2026-12-01 have the outcome `error`.

**Fault 1, the lookup.** `resolveCli` in `ai-sdlc-plugin/hooks/lib/context-surface.js` tries `AI_SDLC_CONTEXT_CLI`, then `<project>/pipeline-cli/bin/cli-context.mjs`, then the bare name `cli-context` on PATH. An adopter normally has none of them. The copy the plugin ships, `<plugin>/node_modules/@ai-sdlc/pipeline-cli/bin/cli-context.mjs`, is never tried. It exists in the installed 0.56.1 plugin. The lookup is confirmed by reading the code; the row counts are the adopter's.

**Fault 2, the silence.** The hook fails open, which is right, but nothing reports that every query fails. Sessions look normal for weeks.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the hook needs one working `cli-context`, not a search of the project or of PATH. 2. Deleted: the project path and the bare PATH name as sources. A repository must not be able to plant code that a hook runs, the rule `hooks/usage-ingest.js` already states. 3. Simplified: reuse `resolveCliBin` from `hooks/lib/cli-command.js`, which already covers `PIPELINE_CLI_BIN`, the plugin's own copy and the monorepo copy beside the plugin. 4. Accelerated: no failed process start on each hook call. 5. Automated: a doctor check finds a hook that only fails.

- **Lookup.** `resolveCli` uses `AI_SDLC_CONTEXT_CLI` when set, else `resolveCliBin('cli-context.mjs', env)` run with `process.execPath`. Both callers in the file, surfacing and the session knowledge sync, get the same result.
- **Nothing found.** The hook stays fail-open and still writes an `error` row, so the doctor check can see it.
- **Doctor.** A new read-only check reads the load rows of the last 7 days under `.ai-sdlc/context/sessions/`. It warns when there are at least 20 rows and every one has the outcome `error` or `timeout`, and gives the counts and the resolved `cli-context` path or that none was found. With fewer rows, or no directory, it reports nothing wrong.

## Acceptance Criteria

- [x] #1 With no `AI_SDLC_CONTEXT_CLI`, a project without `pipeline-cli/` and no `cli-context` on PATH, the hook runs the copy in the plugin's `node_modules` and surfaces a hit (test with a stub plugin directory).
- [x] #2 `AI_SDLC_CONTEXT_CLI` still wins when set (test).
- [x] #3 A `pipeline-cli/bin/cli-context.mjs` inside the project directory is not run because of its place in the project (test).
- [x] #4 In this monorepo the hook still resolves a working `cli-context` when the plugin has no `node_modules` copy (test).
- [x] #5 When no CLI is found, the hook exits 0 and writes one load row with outcome `error` (test).
- [x] #6 Doctor warns on 20 or more recent load rows that all failed, and does not warn when one row is `empty` or a hit, when there are fewer than 20 rows, or when all rows are older than 7 days (tests).
- [x] #7 `docs/operations/doctor.md` lists the check.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Reported by an adopter's planner session on 2026-12-26; the lookup order was confirmed on main at 1ae574073.
- **Related.** AISDLC-1494 added the `error` and `timeout` load rows that the doctor check reads.
- **Knowledge store.** `cli-context query "context retrieval hook"` returned no entries on 2026-12-25.

## Final Summary

## Summary

The context retrieval hook now runs `AI_SDLC_CONTEXT_CLI` or else the `cli-context` shipped with the plugin, no longer the project copy or PATH. A new `context-retrieval` doctor check warns when at least 20 load rows from the last 7 days all failed.

## Changes

- ai-sdlc-plugin/hooks/context-surface.test.mjs
- ai-sdlc-plugin/hooks/lib/context-surface.js
- ai-sdlc-plugin/hooks/lib/knowledge-sync.js
- docs/operations/doctor.md
- orchestrator/src/cli/commands/doctor-checks.test.ts
- orchestrator/src/cli/commands/doctor-checks.ts

## Design decisions

Draft PR opened. Behaviour change, as the task asks: a `cli-context` installed only on PATH is no longer used; set `AI_SDLC_CONTEXT_CLI` for that. When no CLI is found and the knowledge backend is not `files`, session start now reports the sync status as unavailable. The full build, lint, format check and tests ran before the rebase onto c72b1b21e and were not re-run in full afterwards; the pre-push checks, including patch coverage, passed on the rebased commit. The task file in the worktree has an uncommitted status change (To Do to In Progress) that was there before I started; I left it for finalize.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (28751 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
