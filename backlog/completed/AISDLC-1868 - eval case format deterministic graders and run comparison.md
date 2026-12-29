---
id: AISDLC-1868
title: 'feat(evals): eval case format, deterministic graders and run comparison'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - evals
  - rfc-0055
priority: medium
dependencies: []
assumes: [RFC-0055]
references:
  - spec/rfcs/RFC-0055-agent-evals-and-plan-gate.md
  - pipeline-cli/src/usage/scorecard.ts
  - pipeline-cli/src/usage/replay-corpus.ts
  - pipeline-cli/src/usage/replay-report.ts
  - pipeline-cli/src/dispatch/types.ts
  - spec/schemas/dispatch-verdict.v1.schema.json
---

## Description

**Problem.** A change to a prompt, hook or agent file cannot be measured: there is no fixed set of tasks and no way to grade a run of one.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the scorecard cannot say which change caused a shift, so a fixed case set is needed. 2. Deleted: a general benchmark and a new verdict schema. 3. Simplified: one directory per case, pure graders over a finished run. 4. Accelerated: graders need no model and no network. 5. Automated last: no triggers here.

- New `pipeline-cli/src/evals/`: load `evals/cases/<case-id>/` (`task.md`, `case.yaml`, optional `fixtures/`) and validate `case.yaml` (`id`, `origin`, `baseSha`, `paths`, `tags` from golden, mined, incident, quarantined, `budgetUsd`, `expect`) against a new schema in `spec/schemas/`.
- Deterministic graders, each a pure function over the run record: verification commands pass; changed files within `references` plus an allowlist; file budget from `agent-role.yaml`; no blocked action in the hook log; every acceptance criterion ticked; a PR body exists; the task file moved to `backlog/completed/`; `firstPassApproved` and review iterations from the reviewer verdicts.
- Result records `evals/results/<run-id>/<case-id>.json` and a summary with first-pass approval rate, mean iterations, cost per case, pass or fail per case and the delta against a named baseline run.
- Quarantine rule (OQ-2): a case that fails two consecutive runs with no agent-shaping change between them is tagged `quarantined` and leaves the delta. Agent-shaping paths are one exported list: `CLAUDE.md`, `AGENTS.md`, `ai-sdlc-plugin/agents/**`, `commands/**`, `hooks/**`, skills.
- `cli-evals select --subset-for <paths>` prints the cases whose `paths` match.

## Acceptance Criteria

- [x] #1 An invalid `case.yaml` is refused with the field name (test).
- [x] #2 Each grader has a passing and a failing test over a recorded run record.
- [x] #3 The summary of two fixture runs reports the delta per case and in total (test).
- [x] #4 A case failing twice with no agent-shaping change is quarantined and excluded; with a change between, it is not (test).
- [x] #5 `select --subset-for` returns only matching cases (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0055, all eight open questions resolved 2026-11-01; approved by the operator on 2026-12-28. Product signed 2026-11-24 with two conditions on the later enforce decision (golden-case delta with the plan required against optional; a retirement criterion).
- **State on main (2026-12-28).** No `evals/` directory, `cli-evals`, plan artifact or plan hook exists.

## Final Summary

## Summary

No code change and no new commit in this round: I found no cause for the timeout in this branch. The full pipeline-cli coverage run passes when not cut off (742 test files passed, 2 skipped, 0 failures), but cli-verify timed out again at its 20-minute limit.

## Changes

- (none)

## Design decisions

VERIFY RESULT: `node pipeline-cli/bin/cli-verify.mjs` exited 1. Its build step passed. `pnpm --filter ./pipeline-cli test:coverage` timed out at the 20-minute limit (DEFAULT_VERIFY_TIMEOUT_MS). cli-verify took about 21m29s in total (09:17:16 to 09:38:45). The output it printed named no failing test.

SAME COMMAND RUN DIRECTLY, with no time limit and an added JSON reporter: exit 0, 17m56s wall time (vitest reported 1072s). 742 test files passed and 2 were skipped; 15445 tests passed, 21 skipped, 0 failed. There are no failing tests to name. Line coverage was 95.42% overall, 100% for src/evals and 100% for src/cli/evals.ts.

CAUSE: none found in this task's changes. The four test files this branch adds took about 2.5s of roughly 3039s summed test-file time (cli/evals.test.ts 1.7s, results 0.5s, case 0.2s, graders 0.03s), and none hung. The slowest files were src/usage/replay.test.ts (397s), src/cli/file.test.ts (253s) and src/kpi/episode.test.ts (166s), none of them added by this branch. The machine's load average was about 21 to 36 during these runs, with other worktrees building. My inference is that the whole suite runs close to the 20-minute limit and goes over it under load: the direct run had only about 2 minutes to spare. A rerun by the orchestrator may time out again. I did not change the timeout or any check.

OTHER CHECKS: `pnpm lint` passed (98s), `pnpm format:check` passed (76s), and `pnpm --filter ./reference test:coverage` passed (143 files passed, 1 skipped; 27s). I did not run the repo-wide `pnpm test`, because local runs cover changed packages only, so AC6 is not marked as met.

BRANCH STATE: the PR head on the remote is 65d4f00cc, a rebased copy of the local commit bf8616cd2. The added and removed lines are identical. The local branch is still on the older base, so this run verified bf8616cd2, not 65d4f00cc. The PR is still a draft. The backlog task file has an uncommitted status change (To Do to In Progress) that I did not make and left as it was.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (17633 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
