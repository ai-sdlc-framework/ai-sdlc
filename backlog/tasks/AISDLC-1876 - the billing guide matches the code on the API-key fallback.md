---
id: AISDLC-1876
title: 'docs(billing): the billing guide matches the code on the API-key fallback'
status: In Progress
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

- [ ] #1 No text says the orchestrator retries with `--spawner api-key` (test on the warning string).
- [ ] #2 The guide names both remaining ways.
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0060 OQ-10 resolution (DEC-0581) names this correction as owed. No behaviour changes.
