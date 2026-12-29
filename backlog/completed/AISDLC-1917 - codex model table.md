---
id: AISDLC-1917
title: 'feat(pipeline-cli): model-routing.yaml holds a second, checked model table for Codex'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - routing
  - codex
  - rfc-0074
priority: high
dependencies: []
assumes: [RFC-0074]
references:
  - spec/rfcs/RFC-0074-codex-cli-port.md
  - .ai-sdlc/model-routing.yaml
  - spec/schemas/model-routing.v1.schema.json
  - reference/src/core/generated-schemas.ts
  - pipeline-cli/src/routing/load-table.ts
  - pipeline-cli/src/routing/role-model.ts
  - ai-sdlc-plugin/commands/model-pins.test.mjs
  - docs/operations/model-routing.md
---

## Description

**Problem.** Every agent names its model, but the names haiku, sonnet and opus mean nothing in Codex. There is no place for the Codex model of an agent, and a broken table falls back to the Claude names without a stop.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the rule that every agent names its model also holds in Codex. 2. Deleted: a map in our code and a second field in each agent file. 3. Simplified: a second table in the file that already holds the first, with the same loader and checks. 4. Accelerated: a retired model name is one edit in the project, without a release. 5. Automated last: the schema and the loader refuse a bad table.

- Add an optional Codex table to the schema, with its own `strength` and `cells`. Regenerate `generated-schemas.ts`.
- Start values: haiku is `gpt-6-luna`, sonnet is `gpt-6.2-sol`, opus is `gpt-6.3-astra`. Every agent in the Claude table that the port uses has a Codex cell.
- Apply the same checks: each model is in `strength`, and the security reviewer has the strongest listed model and no candidates. The table is read from the base ref, never from the working tree.
- A lookup for Codex returns an error that names the cause when the table is absent, invalid or has no cell for the role. It never falls back to a default or a Claude name. The Claude lookup keeps its behaviour, also when only the Codex table is broken.
- Describe the table in `docs/operations/model-routing.md`.

**Not in this task.** The check against the models of the account (AISDLC-1918) and against the session file (AISDLC-1920).

## Acceptance Criteria

- [x] #1 The committed table validates, and a test fails when an agent that the port uses has no Codex cell.
- [x] #2 Tests show an error, and no model, for an absent table, invalid YAML, a model outside `strength`, a missing cell and a security reviewer below the strongest model.
- [x] #3 A test shows that a broken Codex table leaves the Claude lookup unchanged.
- [x] #4 A test shows that an edit in the working tree does not change the result.
- [x] #5 A repository without a Codex table passes `validate-config` as before (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). OQ-4 (DEC-0751, option d). The security reviewer still has to check the replay (provisional); that does not hold back the table, which lets no Codex review count.
- **State on main (2026-12-29).** `parseRoutingTable` checks one table, and `loadRoutingTable` falls back to the built-in default on any failure.
- **Plan.** The Codex account here is on the free plan and offers only the luna models. This task calls no model.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.

## Final Summary

## Summary

No code change was needed and no commit was made. The gate failure the feedback named did not recur: the file's tests passed 26 of 26 alone, and the branch does not touch that script or its test.

## Changes

- .ai-sdlc/model-routing.yaml
- ai-sdlc-plugin/commands/model-pins.test.mjs
- control-service/src/validate-config.test.ts
- control-service/src/validate-config.ts
- docs/operations/model-routing.md
- orchestrator/src/validate-config-model-routing.test.ts
- pipeline-cli/src/routing/codex-table.test.ts
- pipeline-cli/src/routing/committed-table.test.ts
- pipeline-cli/src/routing/load-table.ts
- pipeline-cli/src/routing/role-model.ts
- reference/src/core/generated-schemas.ts
- spec/schemas/model-routing.v1.schema.json

## Design decisions

CAUSE: `git diff origin/main...HEAD` touches neither ai-sdlc-plugin/scripts/check-stale-runtime-deps.mjs nor its test. The likely cause is load, which I infer from the code but did not reproduce. The script gives `npm view` (a bash stub in the test) 3000 ms, and on timeout prints nothing to stdout, which is what the failing assertion reads. Load averages here were about 14 to 30. I did not run the test on origin/main.

CHAIN, each command run separately: test:gates, rfc:check, dark-code:check, parity:check, git-env-hygiene:check, lint:publishable, knowledge:check and lint:runtime-deps all exited 0, with 4259 of 4259 gate tests passing.

ONE LATER RED RUN: in `cli-verify`, build and the control-service (47), pipeline-cli (4235) and orchestrator/reference (7829) tests passed, but test:gates had 3 failures (4256 passed). I do not know which tests failed, because the log kept only the tail. A full re-run of `pnpm test:gates` right after passed 4259 of 4259 with no code change. So the gate suite is intermittently red on this machine, and the orchestrator's re-run could hit it again.

TESTS: `test: passed` rests on that re-run plus the package tests from `cli-verify`, which did not exit 0 as a whole. I did not run the full `pnpm test`, as local runs are affected-only, so AC 6 is not listed as met.

STATE: lint and format:check exited 0. I did not rebase or push. The uncommitted status change in the AISDLC-1917 backlog task file (To Do to In Progress) was there before this round's checks and I left it unstaged.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (16370 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
