---
id: AISDLC-1671
title: 'fix(doctor): plain doctor never runs commands from .husky files; hook-env-hygiene reads the hooks instead'
status: Done
assignee: []
created_date: '2026-12-20'
labels:
  - security
  - fix
  - doctor
priority: high
dependencies: []
references:
  - orchestrator/src/cli/commands/doctor-checks.ts
  - orchestrator/src/cli/commands/doctor.ts
  - docs/operations/doctor.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: `docs/operations/doctor.md` calls plain `ai-sdlc doctor` (no `--fix`) a read-only audit, but its `hook-env-hygiene` check (AISDLC-1129, `checkHookEnvHygiene` in `doctor-checks.ts`) passes the preamble of every file in `<repo>/.husky/` to `sh -c` with the caller's environment. `hookPreamble` cuts the file at the first column-0 gate line from a fixed prefix list. When a hook has no such line, or the gate is indented, the hook's own commands (tests, `npx`, file writes) run, and so do non-hook files such as `.husky/README.md`. 2. Deleted: the `sh -c` run of hook text. 3. Simplified: decide the check by reading the hook text. Before the first command that is not an assignment, `export`, `unset`, comment or blank line, it must contain `unset` of `GIT_DIR` and `GIT_WORK_TREE`, or the equivalent `env -u`. Fall back to `warn` ("could not evaluate") when the text is not that simple, never to running it. 4. Accelerated: none. 5. Automated: none.

Only regular files that are hooks git knows by name (`pre-commit`, `pre-push`, `commit-msg` and the rest of githooks(5)) are evaluated. Other files in `.husky/` are skipped.

## Context

- Knowledge store: `cli-context query "doctor husky hook env hygiene"` returned no entries on 2026-12-20.
- Origin: AISDLC-1129 specified running the preamble under `sh`. The prefix list fits this repository's own hooks, not adopter hooks.
- The incident the check guards against: `docs/operations/incidents/2026-10-30-parent-checkout-deleted-by-pre-push-coverage-gate.md`.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 With a `.husky/pre-commit` containing `npm test` and a line that creates a file, plain `ai-sdlc doctor` neither starts `npm` nor creates the file (test with a stub `npm` first on PATH and a marker file).
- [x] #2 With a `.husky/pre-commit` whose `npx lint-staged` line is indented inside an `if` block, and a `.husky/README.md` containing a line that creates a file, plain `ai-sdlc doctor` neither starts `npx` nor creates the file.
- [x] #3 `hook-env-hygiene` fails for a hook whose first gate command runs before `GIT_DIR`/`GIT_WORK_TREE` are unset, and passes for the `pre-push` that `ai-sdlc init` creates and for this repository's own `.husky/` hooks.
- [x] #4 No code path in `checkHookEnvHygiene` calls `runCommand`; a unit test asserts the adapter's `runCommand` is not called.
- [x] #5 `docs/operations/doctor.md` lists `hook-env-hygiene` in its check table and says it reads hook files without running them.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->

## Final Summary

## Summary

`hook-env-hygiene` now reads the git hook files in `.husky/` and runs none of them, so plain `ai-sdlc doctor` no longer executes hook text. Draft PR #3799 is open.

## Changes

- orchestrator/src/cli/commands/doctor-checks.ts
- orchestrator/src/cli/commands/doctor-checks.test.ts
- orchestrator/src/cli/commands/init-features.test.ts
- docs/operations/doctor.md
- .husky/pre-commit
- .husky/pre-push
- backlog/tasks/AISDLC-1671 - doctor checks husky hooks without running them.md

## Design decisions

I moved the `unset` line to the top of this repository's .husky/pre-commit and .husky/pre-push. The static reader does not follow the `if` blocks that came before it, and AC3 requires these hooks to pass. Adopters whose hooks have control flow or a husky.sh source line above the `unset` now get `warn`. The reader also accepts `set` and `:` in the preamble, because the pre-push that `ai-sdlc init` creates starts with `set -eu`. The task file is still in backlog/tasks/ with status In Progress; the pre-push did not move it to completed/.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
