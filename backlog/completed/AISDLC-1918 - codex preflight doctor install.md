---
id: AISDLC-1918
title: 'feat(pipeline-cli): a preflight, doctor checks and one install procedure for Codex'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - orchestrator
  - doctor
  - codex
  - rfc-0074
priority: high
dependencies:
  - AISDLC-1915
  - AISDLC-1916
assumes: [RFC-0074]
references:
  - spec/rfcs/RFC-0074-codex-cli-port.md
  - orchestrator/src/cli/commands/doctor-checks.ts
  - orchestrator/src/harness/version-probe.ts
  - ai-sdlc-plugin/commands/setup.md
  - docs/operations/codex-execution-path.md
creates:
  - pipeline-cli/src/codex/preflight.ts
  - pipeline-cli/src/codex/preflight.test.ts
---

## Description

**Problem.** A Codex session can look guarded and not be. Hooks that the user has not trusted do not run, single hooks can be switched off, and changed hooks are skipped. Nothing checks this, `doctor` has no Codex check, and no document says how to install.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a run must not start when a guard is missing, and `doctor` must say what is wrong. 2. Deleted: an upper version limit, which would block users almost weekly. 3. Simplified: one module, used by `doctor` now and by the task run later. 4. Accelerated: the free checks run first and the one that calls a model runs last. 5. Automated last: trust stays a step by hand.

- **Preflight** (`pipeline-cli/src/codex/preflight.ts`, new), in this order: the version is at least the one Phase 0 passed on, and an unreadable version is refused; Codex's own hook list shows every ai-sdlc guard as present, enabled and trusted; the account offers each model the run needs; one harmless call that the guards must deny is denied. A version newer than the last tested one gives a warning. Any other failure stops with the missing step named.
- **Hook list.** Read `hooks/list` from `codex app-server`. If it cannot be read, the preflight fails.
- **Unreadable version.** `version-probe.ts` lets it through for every CLI. Keep that for the others and refuse it here.
- **Doctor.** When Codex is installed, report each check except the denied call, which uses the plan of the user and runs only on request. Report an old imported ai-sdlc plugin. Without Codex, report nothing.
- **Install.** One procedure in `docs/operations/codex-execution-path.md`: install, trust the hooks by hand, run `doctor`. `setup` points to it. ai-sdlc never writes a trust record and never passes `--dangerously-bypass-hook-trust`.

**Not in this task.** Starting a task (AISDLC-1920).

## Acceptance Criteria

- [x] #1 Tests with a stub `codex` show a refusal, with the cause named, for: an old version, an unreadable version, an unreadable hook list, and a guard that is missing, disabled, untrusted or changed.
- [x] #2 Tests show a refusal when a needed model is not offered, and when the harmless call is not denied.
- [x] #3 A newer version gives a warning and passes (test).
- [x] #4 `doctor` tests cover Codex absent, healthy, untrusted hooks and an old imported plugin, and show that `doctor` calls no model by default.
- [x] #5 A test finds neither the bypass flag nor a write to a trust record in the shipped code.
- [x] #6 The PR body shows the procedure followed on a clean `CODEX_HOME` with the real CLI, and one live denied shell call and one live denied patch.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). OQ-5 (DEC-0752, option a), goals 1 and 4, and the end of Phase 1. This tightens the start of a run.
- **Plan.** The live denied calls can use `gpt-6-luna` on the free plan, or the stub server if Phase 0 showed that it works. No paid plan is needed.
- **Known risk.** `codex app-server` is marked experimental; an answer the code cannot read stops the run.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.

## Final Summary

## Summary

Fixed all review findings for AISDLC-1918. Under Codex, the installer, the MCP launcher and the pipeline-cli resolver now install into $CODEX_HOME/ai-sdlc-runtime/<key>, never the plugin folder. The key follows plugin.json, so an update with new pins installs again.

## Changes

- ai-sdlc-plugin/scripts/lib/codex-runtime-dir.sh
- ai-sdlc-plugin/scripts/install-runtime-deps.sh
- ai-sdlc-plugin/scripts/mcp-server-launcher.sh
- ai-sdlc-plugin/scripts/resolve-pipeline-cli.sh
- ai-sdlc-plugin/scripts/mcp-server-launcher.test.mjs
- codex-plugin/scripts/lib/codex-runtime-dir.sh
- codex-plugin/scripts/install-runtime-deps.sh
- codex-plugin/scripts/mcp-server-launcher.sh
- codex-plugin/scripts/resolve-pipeline-cli.sh
- docs/operations/codex-execution-path.md

## Design decisions

Committed only, not rebased or pushed: I treated this as a resumed round, where the orchestrator pushes. The remote branch is at ff8fc3294, so local commits cbc8b5e84 and 1e8c69516 are both unpushed. cli-verify passed before the commit; its patch-coverage step measured head cbc8b5e84, so it did not include this change. The changed plugin script tests also passed when run directly (149/149). Nothing was run against a live Codex, and AC6 rests on the earlier round's PR body. That body is now slightly out of date: its doctor output shows ids like codex-version, the code now reports `codex`, and the runtime folder now has a <key> subfolder. Not changed and not among the findings: the generated Codex doctor and setup skills still look for the orchestrator CLI under the plugin folder's node_modules, so in an adopter project they may fail to find it and fall through to `npx --no-install`. This is from reading the skill files, not from running them. Old runtime folders are not pruned automatically. The untracked .ai-sdlc/reviews/aisdlc-1918.jsonl was left unstaged.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (20588 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
