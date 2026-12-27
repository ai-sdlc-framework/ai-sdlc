---
id: AISDLC-1785
title: 'docs: say where a project puts the conventions its agents must follow'
status: Done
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

- [x] #1 The page exists, is listed in `docs/getting-started/meta.json` and is linked from `docs/getting-started/onboarding.md`.
- [x] #2 It covers the five points above, and each statement about Claude Code behaviour links to its documentation and was checked against it.
- [x] #3 It states the Codex reviewer behaviour that is on `main` at the time.
- [x] #4 It names no path that RFC-0037 proposed and the framework does not read, such as `.ai-sdlc/project-context.md`.
- [x] #5 `pnpm format:check` and the docs checks pass.

## Context

- **Origin.** Follow-up of DEC-0662 (RFC-0037 OQ-2). The operator approved filing this task in the planner session on 2026-12-26.
- **Provisional.** The RFC author, Alexander Kline, has not reviewed the answers yet.
- **Related.** AISDLC-1786 (the Codex reviewers receive the conventions).

## Final Summary

## Summary

The page saying where a project puts its agent conventions is on draft PR #4200, rebased onto main. Its Codex section is rewritten for AISDLC-1786: the earlier advice to import AGENTS.md from CLAUDE.md would not have reached Codex reviewers, because imports are not expanded.

## Changes

- docs/getting-started/project-conventions.md
- docs/getting-started/meta.json
- docs/getting-started/onboarding.md

## Design decisions

PR #4200 and two commits already existed from an earlier round; I added one commit, pushed with --force-with-lease and updated the PR description. Page: /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1785/docs/getting-started/project-conventions.md. The new Codex section has not been through review: the earlier approval in .ai-sdlc/reviews/aisdlc-1785.jsonl is for the previous text. Its claims come from the scripts and agent files on main, not from a live Codex run. The symlink alternative was checked against the Claude Code memory page; the other Claude Code links were checked in the earlier round, not rechecked now. Two files are left uncommitted in the worktree for the orchestrator: the task file (status changed to In Progress) and the untracked review record.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29150 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 1 review approved (harness: correctness-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
