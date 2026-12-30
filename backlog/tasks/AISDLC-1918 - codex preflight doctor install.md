---
id: AISDLC-1918
title: 'feat(pipeline-cli): a preflight, doctor checks and one install procedure for Codex'
status: In Progress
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

- [ ] #1 Tests with a stub `codex` show a refusal, with the cause named, for: an old version, an unreadable version, an unreadable hook list, and a guard that is missing, disabled, untrusted or changed.
- [ ] #2 Tests show a refusal when a needed model is not offered, and when the harmless call is not denied.
- [ ] #3 A newer version gives a warning and passes (test).
- [ ] #4 `doctor` tests cover Codex absent, healthy, untrusted hooks and an old imported plugin, and show that `doctor` calls no model by default.
- [ ] #5 A test finds neither the bypass flag nor a write to a trust record in the shipped code.
- [ ] #6 The PR body shows the procedure followed on a clean `CODEX_HOME` with the real CLI, and one live denied shell call and one live denied patch.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). OQ-5 (DEC-0752, option a), goals 1 and 4, and the end of Phase 1. This tightens the start of a run.
- **Plan.** The live denied calls can use `gpt-6-luna` on the free plan, or the stub server if Phase 0 showed that it works. No paid plan is needed.
- **Known risk.** `codex app-server` is marked experimental; an answer the code cannot read stops the run.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.
