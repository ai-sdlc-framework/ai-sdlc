---
id: AISDLC-1922
title: 'feat(pipeline-cli): cli-usage replay can run a reviewer in Codex'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - usage
  - codex
  - rfc-0074
priority: medium
dependencies:
  - AISDLC-1917
assumes: [RFC-0074]
references:
  - spec/rfcs/RFC-0074-codex-cli-port.md
  - pipeline-cli/src/usage/replay-commands.ts
  - pipeline-cli/src/usage/replay-sandbox.ts
  - pipeline-cli/src/usage/replay-run.ts
  - pipeline-cli/src/usage/replay-report.ts
  - spec/rfcs/RFC-0050-usage-ledger-and-model-routing.md
  - docs/operations/model-routing.md
---

## Description

**Problem.** A security review in Codex may count only after a replay of past reviews meets the bar of RFC-0050. Today the replay starts only `claude`, so this cannot be measured.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a weaker security review would loosen the merge gate, so it is measured first. 2. Deleted: a second replay command. 3. Simplified: the same corpus, clone, limits and scoring, with another way to start the reviewer. 4. Accelerated: `--dry-run` and a stub need no model. 5. Automated last: a person starts each replay and confirms the cost.

- Add a choice of CLI to `cli-usage replay`; `claude` stays the default.
- Start each Codex review with `codex exec` in a read-only sandbox, in the same throwaway clone and with a cleaned environment. Load no MCP server, no project configuration and no user hooks. Also remove `AGENTS.md` and `.codex/` of the replayed commit.
- Refuse to run when the installed Codex lacks a flag that this needs. Never fall back to a weaker mode.
- Allow a Claude reference model and a Codex candidate in one report, so that both see the same items. Record the CLI of each score.
- Keep `--confirm-spend`, the item limit and the unit limit. Do not write to the reviews ledger or to a verdict.

**Not in this task.** Running the security replay with the strong model (AISDLC-1923), and any change to the routing.

## Acceptance Criteria

- [ ] #1 With a stub `codex`, a replay scores known-defect and clean items for a Codex candidate and a Claude reference in one report (test).
- [ ] #2 Tests read the arguments and the environment of the process: read-only sandbox, no MCP server, no bypass flag, and no variable that names the repository.
- [ ] #3 A missing flag refuses the run (test).
- [ ] #4 The clone holds no `AGENTS.md` and no `.codex/` of the replayed commit (test).
- [ ] #5 Without `--confirm-spend` no process starts, and the limits stop a run (test).
- [ ] #6 The Claude replay tests pass without edits to their expectations.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). OQ-4 (DEC-0751) asks for "a replay that can run Codex" in Phase 2.
- **Pending review.** The security reviewer checks the replay (OQ-4 is provisional until then).
- **Plan.** No paid plan is needed to build and test this. A short real check can use `gpt-6-luna`.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.
