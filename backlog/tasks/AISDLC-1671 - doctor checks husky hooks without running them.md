---
id: AISDLC-1671
title: 'fix(doctor): plain doctor never runs commands from .husky files; hook-env-hygiene reads the hooks instead'
status: In Progress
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
- [ ] #1 With a `.husky/pre-commit` containing `npm test` and a line that creates a file, plain `ai-sdlc doctor` neither starts `npm` nor creates the file (test with a stub `npm` first on PATH and a marker file).
- [ ] #2 With a `.husky/pre-commit` whose `npx lint-staged` line is indented inside an `if` block, and a `.husky/README.md` containing a line that creates a file, plain `ai-sdlc doctor` neither starts `npx` nor creates the file.
- [ ] #3 `hook-env-hygiene` fails for a hook whose first gate command runs before `GIT_DIR`/`GIT_WORK_TREE` are unset, and passes for the `pre-push` that `ai-sdlc init` creates and for this repository's own `.husky/` hooks.
- [ ] #4 No code path in `checkHookEnvHygiene` calls `runCommand`; a unit test asserts the adapter's `runCommand` is not called.
- [ ] #5 `docs/operations/doctor.md` lists `hook-env-hygiene` in its check table and says it reads hook files without running them.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->
