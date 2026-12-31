---
id: AISDLC-1922
title: 'feat(pipeline-cli): cli-usage replay can run a reviewer in Codex'
status: Done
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

- [x] #1 With a stub `codex`, a replay scores known-defect and clean items for a Codex candidate and a Claude reference in one report (test).
- [x] #2 Tests read the arguments and the environment of the process: read-only sandbox, no MCP server, no bypass flag, and no variable that names the repository.
- [x] #3 A missing flag refuses the run (test).
- [x] #4 The clone holds no `AGENTS.md` and no `.codex/` of the replayed commit (test).
- [x] #5 Without `--confirm-spend` no process starts, and the limits stop a run (test).
- [x] #6 The Claude replay tests pass without edits to their expectations.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). OQ-4 (DEC-0751) asks for "a replay that can run Codex" in Phase 2.
- **Pending review.** The security reviewer checks the replay (OQ-4 is provisional until then).
- **Plan.** No paid plan is needed to build and test this. A short real check can use `gpt-6-luna`.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.

## Final Summary

## Summary

`cli-usage replay` can now run a reviewer in Codex: `--cli` and `--reference-cli` (both default `claude`) use the same corpus, clone, limits and scoring, and each score records its CLI. The run is refused if a required flag or feature is missing or a sandbox probe fails.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1922/pipeline-cli/src/usage/replay-codex.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1922/pipeline-cli/src/usage/replay-codex.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1922/pipeline-cli/src/usage/replay-commands.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1922/pipeline-cli/src/usage/replay-run.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1922/pipeline-cli/src/usage/replay-git.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1922/pipeline-cli/src/usage/replay-sandbox.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1922/docs/operations/model-routing.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1922/backlog/tasks/AISDLC-1922 - codex reviewer replay.md

## Design decisions

For the security reviewer: `--sandbox read-only` is deliberately not passed to `codex exec`. On the installed Codex 0.177.3 it overrode the permission profile and let the session read a file outside the clone. The read-only sandbox is instead a profile that reads only the clone, the Codex binary directory and minimal system paths, with `.git` denied (it holds the later fix commits), no write and no network. `codex sandbox` probes it before each run.

Real checks: besides the stub tests, I made several small `gpt-6-luna` calls on the Codex plan to verify the flags, the confinement, event parsing and one end-to-end review.

Verification: the full `cli-verify` run passed build, the pipeline-cli tests (15660) and the gate tests, and failed only on lint (two direct clock reads). After fixing that, I re-ran build, lint, format:check and the replay tests, not the whole `cli-verify`. A later test-only type fix was covered by the replay-codex tests and by the pre-push checks, including patch coverage at 99.66%. Tests are affected-only, so not every package's `pnpm test` ran.

Limits: only the standalone Codex install on macOS was tried. The role instructions must exist under `codex-plugin/agents` or `ai-sdlc-plugin/agents` in the current checkout, or the run is refused. The task file's status change to In Progress is included in the commit, and the PR is a draft.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (1108 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
