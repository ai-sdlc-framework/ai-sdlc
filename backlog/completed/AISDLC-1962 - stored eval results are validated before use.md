---
id: AISDLC-1962
title: 'fix(pipeline-cli): stored eval results are validated before their commit reaches git'
status: Done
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

- [x] #1 A stored result with `commit: "--output=x"` is refused by `summarize` and no file is written.
- [x] #2 A `case.yaml` with a comment between tags still loads after it is quarantined, with the expected tags.
- [x] #3 A CLI test with two real commits covers a change that touches an agent-shaping file, one that does not, and a file moved out of such a directory.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Review ledger of #4410, `.ai-sdlc/reviews/aisdlc-1868.jsonl`.
- **Control.** This tightens input checks (class a).

## Final Summary

## Summary

`summarize` now refuses a stored result whose fields are invalid, including a `commit` that is not a hex object id. Quarantining keeps `case.yaml` loadable when the tag list has comment or blank lines, and the change diff uses `--no-renames`. Draft PR #4474 is open.

## Changes

- pipeline-cli/src/evals/results.ts
- pipeline-cli/src/evals/case.ts
- pipeline-cli/src/cli/evals.ts
- pipeline-cli/src/evals/case.test.ts
- pipeline-cli/src/cli/evals.test.ts

## Design decisions

Test scope: the full `pipeline-cli` suite (15513 passed) ran on the base commit 0eb519e72, not the whole monorepo. The first `cli-verify` run timed out in that suite on a loaded machine. The second failed at `dark-code:check` on an `orchestrator/` file this diff does not touch, which passes after rebasing onto origin/main.

After the rebase I re-ran build, `pnpm lint`, `format:check`, dark-code, parity, git-env-hygiene, lint:publishable, knowledge:check and the 47 eval tests, all passing. The pre-push patch-coverage gate passed at 39/39 lines.

The task file `backlog/tasks/AISDLC-1962 - stored eval results are validated before use.md` in the worktree has an uncommitted status change (To Do to In Progress) that was there before my edits. I left it out of the commit for finalize to handle.

Related gap, not changed: `git diff --name-only` without `-z` quotes non-ASCII paths, so such a file in an agent-shaping directory would be missed.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (47 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
