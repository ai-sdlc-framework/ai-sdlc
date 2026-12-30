---
id: AISDLC-1962
title: 'fix(pipeline-cli): stored eval results are validated before their commit reaches git'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - evals
  - security
priority: high
dependencies: []
references:
  - pipeline-cli/src/evals/results.ts
  - pipeline-cli/src/evals/case.ts
  - pipeline-cli/src/cli/evals.ts
---

## Description

**Problem.** The reviewers of #4410 (AISDLC-1868) left these findings open.

1. `readRun` casts `evals/results/<run>/<case>.json` to a result without checking it, and `summarize` passes its `commit` to `git diff --name-only <from> <to> --`. A committed result file with `commit: "--output=<path>"` makes git overwrite that path when a maintainer runs `summarize`.
2. `TAGS_RE` stops at a comment or blank line between tags, so `tagQuarantined` can write a `case.yaml` that no longer parses.
3. `git diff` detects renames, so a file moved out of an agent-shaping directory is missed and a case can be quarantined wrongly.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: stored results are read back from the repository, so they are untrusted input. 2. Deleted: the unchecked cast. 3. Simplified: `readRun` uses the commit rule `readRecord` already has. 4. Accelerated: no new step. 5. Automated last: tests cover each case.

- `readRun` refuses a result whose `commit` does not match `/^[0-9a-f]{7,40}$/`, naming the file.
- `tagQuarantined` parses its own output again and uses the `dump` fallback when the tags do not match.
- The agent-shaping check runs `git diff` with `--no-renames`.

## Acceptance Criteria

- [ ] #1 A stored result with `commit: "--output=x"` is refused by `summarize` and no file is written.
- [ ] #2 A `case.yaml` with a comment between tags still loads after it is quarantined, with the expected tags.
- [ ] #3 A CLI test with two real commits covers a change that touches an agent-shaping file, one that does not, and a file moved out of such a directory.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Review ledger of #4410, `.ai-sdlc/reviews/aisdlc-1868.jsonl`.
- **Control.** This tightens input checks (class a).
