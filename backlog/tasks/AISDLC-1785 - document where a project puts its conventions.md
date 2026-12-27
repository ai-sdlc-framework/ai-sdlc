---
id: AISDLC-1785
title: 'docs: say where a project puts the conventions its agents must follow'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - docs
  - onboarding
priority: medium
dependencies: []
assumes:
  - RFC-0037
references:
  - docs/getting-started/onboarding.md
  - docs/getting-started/meta.json
  - spec/rfcs/RFC-0037-adopter-project-context-inheritance.md
  - docs/operations/README.md
---

## Description

**Problem.** RFC-0037 is answered: the framework adds no context file, and a project puts its conventions in `CLAUDE.md` or `AGENTS.md` (DEC-0661 to DEC-0664). No page tells a project this, so its owner cannot know that dispatched developers and reviewers already read those files.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: agents must follow the conventions of the project; the harness already loads them, so only the instruction is missing. 2. Deleted: the loader, size cap, role sections and include directive that RFC-0037 proposed. 3. Simplified: one page, linked from onboarding. 4. Accelerated: nothing. 5. Automated: nothing.

One page under `docs/getting-started/`, listed in `meta.json` and linked from the onboarding page, that says:

- **Shared conventions** go in `CLAUDE.md`. `AGENTS.md` is read when there is no `CLAUDE.md`, or when `CLAUDE.md` imports it. `ai-sdlc init` creates `CLAUDE.md`, so a project that already had only `AGENTS.md` adds an import line.
- **Reviewer guidance** goes in `.ai-sdlc/review-policy.md`; rules for certain files go in `.claude/rules/` with `paths:`.
- **Longer specifications** are imported with `@path` when every agent needs them, or named by path when an agent should read them on demand. Imports do not reduce context.
- **Size.** Keep `CLAUDE.md` short; the page gives the current guidance of the harness with a link, and shows how a project can add a size test of its own.
- **Codex reviewers.** What a Codex reviewer sees today, matching the behaviour on `main` when the page is written.

## Acceptance Criteria

- [ ] #1 The page exists, is listed in `docs/getting-started/meta.json` and is linked from `docs/getting-started/onboarding.md`.
- [ ] #2 It covers the five points above, and each statement about Claude Code behaviour links to its documentation and was checked against it.
- [ ] #3 It states the Codex reviewer behaviour that is on `main` at the time.
- [ ] #4 It names no path that RFC-0037 proposed and the framework does not read, such as `.ai-sdlc/project-context.md`.
- [ ] #5 `pnpm format:check` and the docs checks pass.

## Context

- **Origin.** Follow-up of DEC-0662 (RFC-0037 OQ-2). The operator approved filing this task in the planner session on 2026-12-26.
- **Provisional.** The RFC author, Alexander Kline, has not reviewed the answers yet.
- **Related.** AISDLC-1786 (the Codex reviewers receive the conventions).
