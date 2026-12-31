---
id: AISDLC-1920
title: 'feat(pipeline-cli): a driver runs one task in Codex with one sandboxed process per agent'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - plugin
  - security
  - codex
  - rfc-0074
priority: medium
dependencies:
  - AISDLC-1918
  - AISDLC-1919
assumes: [RFC-0074]
references:
  - spec/rfcs/RFC-0074-codex-cli-port.md
  - scripts/codex-spawn-agent-bridge.mjs
  - pipeline-cli/src/next-step/next-step.ts
  - pipeline-cli/src/next-step/review-finalize.ts
  - pipeline-cli/src/steps/06-parse-dev-return.ts
  - pipeline-cli/src/cli/index.ts
  - ai-sdlc-plugin/commands/execute.md
  - .husky/pre-commit
creates:
  - pipeline-cli/src/codex/driver.ts
  - pipeline-cli/src/codex/driver.test.ts
---

## Description

**Problem.** Nothing can run a backlog task in Codex to a pull request with the prompts of the plugin. `--spawner codex` uses short built-in prompts, needs a bridge script and does not follow `next-step`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a developer that can write and reviewers that cannot, which subagents of Codex do not give, because they inherit the sandbox. 2. Deleted: a second step sequence. 3. Simplified: one loop over `next-step`, with one `codex exec` per agent, taken from the bridge script. 4. Accelerated: every test uses a stub `codex`. 5. Automated last: the generated `execute` skill starts the driver.

- **Start.** Run the preflight of AISDLC-1918 first. When started inside a Codex sandbox, stop and say to use a terminal or to approve this one command. Never turn the sandbox off.
- **Agents.** Start one `codex exec` per agent with the instructions of the plugin, the model of the Codex table, the role as a launch value, an output schema and JSON events. The developer gets `workspace-write` in the task worktree. A reviewer gets `read-only` and no MCP tool that can write.
- **Commit.** The developer cannot commit in its sandbox, so the pipeline commits its files, with the git hooks on, and gives the real commit id to `next-step`. Refuse files outside the worktree and an empty change.
- **Reviews.** No review by Codex counts yet. The reviews of a Codex run go to Claude Code and must leave the same evidence as today: subagent transcript, start marker and nonce. When Claude Code is not available, stop before the developer starts.
- **Model.** Read the model from the session file of each run. Another model than the table names stops the run.
- **Billing.** Use the subscription that the CLI is signed in to. Remove API key variables from the environment of the child process, and stop when no subscription is signed in.
- **Skill.** Generate the Codex `execute` skill so that it starts the driver.

**Not in this task.** Counting a review by Codex (AISDLC-1921), untrusted runs of outside issues, and the hierarchy sessions.

## Acceptance Criteria

- [ ] #1 With a stub `codex`, one task goes from `spawn-developer` to a draft pull request call through the unchanged `next-step` states (test).
- [ ] #2 Tests read the arguments of each process: developer `workspace-write`, reviewers `read-only`, no bypass flag, and the model of the table.
- [ ] #3 A failed preflight, a start inside a sandbox and a missing Claude Code each stop before an agent starts (test per case).
- [ ] #4 The commit step runs the git hooks, and refuses an empty change and a path outside the worktree (test).
- [ ] #5 A session file that names another model stops the run (test).
- [ ] #6 No API key variable reaches the child process, and a run without a subscription stops (test).
- [ ] #7 A test shows that no verdict record is written from the output of a Codex reviewer.
- [ ] #8 The security reviewer has reviewed the start outside the sandbox, and the PR body links that review.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). OQ-2 (DEC-0749, option a), OQ-1 and OQ-4.
- **Pending review.** OQ-2 is provisional until the security reviewer has checked the approval outside the sandbox. The driver is one module and easy to remove.
- **Known limit.** The commit runs outside the sandbox, and its git hooks run files the developer could have changed. That is the same as in Claude Code today.
- **Plan.** The tests need no Codex plan. A real developer run needs `gpt-6.2-sol`, which the free plan does not offer; AISDLC-1923 holds that part.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.
