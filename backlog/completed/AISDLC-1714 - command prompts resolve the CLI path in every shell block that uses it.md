---
id: AISDLC-1714
title: 'Command prompts work when each shell block runs in a fresh shell: the CLI path is resolved where it is used'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - plugin
  - bug
dependencies: []
references:
  - ai-sdlc-plugin/commands/planner.md
  - ai-sdlc-plugin/commands/executor.md
  - ai-sdlc-plugin/commands/context-capture.md
  - ai-sdlc-plugin/commands/context-hygiene.md
priority: medium
dispatchable: true
---

## Description

**Gap.** An adopter's planner session ran a command from the planner prompt and got `MODULE_NOT_FOUND '/cli-hierarchy.mjs'` (reported 2026-12-24). `PIPELINE_CLI_BIN` and `BOARD_DIR` were empty.

**Cause.** Claude Code does not keep shell variables between Bash calls. `planner.md` sets both variables in the Step 1 block and uses them in the Step 2 block, in the hand-off commands and in the handoff line at the end. A session that runs the blocks one by one, as written, gets empty values.

**Extent, counted on 2026-12-24 in `ai-sdlc-plugin/commands/`.** `planner.md` uses the CLI path 6 times and sets it once. `executor.md` uses it 4 times and sets it once. `context-capture.md` and `context-hygiene.md` use it 3 times each and never set it. Other command files were counted but not checked block by block. No command file tells the session that variables are lost between calls.

**Effect.** The first command fails, and the session spends a turn finding the path itself or picks a different CLI version.

## Context

`cli-context query "command prompt shell variables CLI path resolution"` returned no knowledge entries. Prior work: AISDLC-245.4 (paths via the plugin), AISDLC-1358 (`cli-bin.json`) and AISDLC-1370 (shell blocks on bash 3.2).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: a prompt must run the CLI of the installed plugin in any repository. It stands. Sharing variables between blocks is not required and does not work.
2. Deleted: the use of a variable that another block set.
3. Simplified: one short way to get the CLI path, the same in every command file.
4. Accelerated: no failed first command.
5. Automated: a test over all command files.

## Acceptance Criteria

- [x] AC-1: every shell block and inline command in `ai-sdlc-plugin/commands/*.md` that uses `PIPELINE_CLI_BIN`, `PLUGIN_SCRIPTS_DIR` or `BOARD_DIR` gets a value without relying on an earlier block.
- [x] AC-2: a test reads all command files and fails, naming the file and line, when one of these variables is used without being set in the same block or command. It fails on the current `planner.md`.
- [x] AC-3: the planner's Step 2 runs in a new shell in a repository without `pipeline-cli/`, and prints the handoff and the orientation.
- [x] AC-4: the full resolution script is not copied into every block; the size limits of the command files still hold.
- [x] AC-5: the blocks still run on bash 3.2 and zsh.

## Final Summary

## Summary

The two failing tests were the executor start-context budget (AISDLC-1067) and the 'stays under the committed ceiling' test. Both were failing because the executor.md additions pushed the start context to 7856 tokens against a ceiling of 7800. I trimmed prose in ai-sdlc-plugin/commands/executor.md to bring it under the ceiling, and did not raise the ceiling. The new fresh-shell test still passes, so every block and inline command still sets or sources its CLI variables.

## Changes

- ai-sdlc-plugin/commands/executor.md

## Design decisions

I did not rebase, push or open a PR this round, as instructed. The trimming removed the 'Details: Continuation' pointer to docs/operations/cli-hierarchy.md, a note about 120k-token rotation, and a few minor phrases. Phrases executor.test.mjs asserts on were restored. Full pnpm build && test && lint && format:check exited 0.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
