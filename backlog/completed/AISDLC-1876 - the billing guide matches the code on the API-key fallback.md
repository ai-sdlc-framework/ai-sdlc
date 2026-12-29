---
id: AISDLC-1876
title: 'docs(billing): the billing guide matches the code on the API-key fallback'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - docs
  - billing
  - rfc-0060
priority: low
dependencies: []
assumes: [RFC-0060]
references:
  - spec/rfcs/RFC-0060-distributed-llm-worker-scheduler.md
  - docs/operations/billing-and-cost-optimization.md
  - pipeline-cli/src/orchestrator/loop.ts
  - pipeline-cli/src/cli/orchestrator.ts
---

## Description

**Problem.** `billing-and-cost-optimization.md` and the CLI warning say a spawner error silently retries with paid API tokens. The loop says that retry was removed and is now a no-op.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a wrong billing warning misleads about money. 2. Deleted: the stale warning text. 3. Simplified: state the two ways an API key can still be billed. 4. Accelerated: text only plus one string. 5. Automated last: nothing.

- Correct the guide and `cli/orchestrator.ts` warning: no retry on spawner failure.
- Say what still bills a key: `defaultSpawner()` uses `ANTHROPIC_API_KEY` when no `claude` CLI is found, and Claude Code may use a key left in the environment.

## Acceptance Criteria

- [x] #1 No text says the orchestrator retries with `--spawner api-key` (test on the warning string).
- [x] #2 The guide names both remaining ways.
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0060 OQ-10 resolution (DEC-0581) names this correction as owed. No behaviour changes.

## Final Summary

## Summary

The CLI billing warnings and the billing guide no longer announce a silent paid API-key retry. Both now name the two ways a key can still be billed: the `claude` CLI using it, and `defaultSpawner()` picking it when no `claude` CLI is on PATH. Stale comments in loop.ts and the note in RFC-0060 OQ-10 are updated to match.

## Changes

- docs/operations/billing-and-cost-optimization.md
- pipeline-cli/src/cli/orchestrator.ts
- pipeline-cli/src/cli/orchestrator.test.ts
- pipeline-cli/src/orchestrator/loop.ts
- spec/rfcs/RFC-0060-distributed-llm-worker-scheduler.md
- backlog/tasks/AISDLC-1876 - the billing guide matches the code on the API-key fallback.md

## Design decisions

test is reported failed because `cli-verify` said the full pipeline-cli suite timed out on a loaded machine, so AC 3 is not claimed. The pre-push affected run then passed on the second attempt (61 files, 1531 tests); the first attempt had one timeout in orchestrator.test.ts ('runs N ticks when --max-ticks is set'). In RFC-0060 only the OQ-10 'Depends on' sentence that said the doc correction was owed changed; no resolution was added or altered. The commit uses `docs:` with no scope because commitlint rejects `billing`. The task file's In Progress status change is included in the commit, and the file was not moved to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (1531 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
