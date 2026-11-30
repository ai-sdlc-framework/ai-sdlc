---
id: AISDLC-1467
title: "cli-file accepts task ids with more than one dot suffix (ENT-31.1.1)"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - bug
dependencies: []
references:
  - pipeline-cli/src/cli/file.ts
---

## Description

Reported by the ai-sdlc-enterprise planner (2026-11-28, pipeline-cli 0.47.0). `cli-file task` refused `ENT-31.1.1` with "cannot derive a task id", so the task was filed by hand (enterprise PR #122), outside cli-file.

Cause, confirmed on main: `taskIdOf()` in `pipeline-cli/src/cli/file.ts` (~131-137) matches the filename with `/^([a-z]+-\d+(?:\.\d+)?)\s/i` and front matter with `/^id:\s*['"]?([A-Za-z]+-\d+(?:\.\d+)?)['"]?\s*$/m`. Both allow at most one `.N` suffix. Backlog.md subtask ids nest, for example `ENT-31.1.1`.

**Five-step review (requirements first).**
1. Question: the requirement is "cli-file files any valid Backlog.md task id". Nested subtask ids are valid.
2. Delete: nothing.
3. Simplify: change `(?:\.\d+)?` to `(?:\.\d+)*` in both regexes. Check whether any other id parser in `pipeline-cli/src` (task-id validation, branch naming, drift checks) has the same single-suffix limit, and fix it in the same PR if so.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [ ] #1 `taskIdOf` returns `ENT-31.1.1` for a filename `ENT-31.1.1 - title.md` and for front matter `id: ENT-31.1.1` (quoted and unquoted); vitest cases cover both, plus one- and two-part ids still parsing as before.
- [ ] #2 Any other single-suffix task-id regex found in `pipeline-cli/src` is fixed the same way, or the PR body lists what was checked and why it was left alone.
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
