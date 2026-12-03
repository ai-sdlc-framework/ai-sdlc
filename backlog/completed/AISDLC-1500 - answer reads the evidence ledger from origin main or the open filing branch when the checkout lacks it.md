---
id: AISDLC-1500
title: "answer reads the evidence ledger from origin/main or the open filing branch when the checkout lacks it"
status: Done
priority: medium
labels:
  - pipeline-cli
  - decisions
  - bug
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/decisions/evidence-ledger.ts
---

## Description

Reported by the ai-sdlc-enterprise planner (pipeline-cli 0.49.0). Right after `add --file --pr` merges, `answer DEC-NNNN <option>` refuses with `cannot read: ENOENT` unless `--evidence` is passed again.

On main:
- `add --file` writes the ledger only into the filing worktree and PR (`decisions.ts:1131-1139`). `storeLedgerLocally` runs only without `--file` (`decisions.ts:1139`, `:2235`).
- `answer` looks for `.ai-sdlc/decisions/evidence/DEC-NNNN.json` only under the working directory and the catalog root (`decisions.ts:2216-2219`). It never looks on origin/main or the open filing branch.
- So a decision filed with `--file` can't be answered without passing `--evidence` again, until the parent checkout is updated (`evidence-ledger.ts:63-68` refuses).

**Five-step review (requirements first).**
1. Question: the requirement is "`answer` finds the ledger `add` recorded, wherever `add` put it".
2. Delete: no extra local copy written by `add --file`. The parent checkout stays read-only.
3. Simplify: when no local ledger exists, read it from origin/main (after the fetch `answer` already does). Failing that, read it from the open add filing branch that AISDLC-1388 already finds. `--evidence` still wins. The ledger check itself is unchanged.
4. Accelerate: the refusal names every place searched.
5. Automate: none.

## Acceptance Criteria
- [x] #1 With no local ledger, `answer` uses the ledger from origin/main when the add PR has merged. Otherwise it uses the ledger from the open add filing branch. Tests cover both.
- [x] #2 An explicit `--evidence` path still takes precedence, and a local ledger still wins over the remote ones. Tests cover both.
- [x] #3 When none exists, the refusal lists every place searched.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

`answer` now finds the evidence ledger when the checkout lacks it: it fetches and reads origin/main, then falls back to the open add filing branch. `--evidence` and a local ledger still take precedence, and when no ledger exists the refusal lists every place searched. Draft PR #3287 is open.

## Changes

- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/file.ts
- pipeline-cli/src/decisions/evidence-ledger.ts
- pipeline-cli/src/cli/decisions-file-flag.test.ts
- pipeline-cli/src/cli/decisions-evidence.test.ts
- docs/operations/decision-authority.md

## Design decisions

`pnpm dark-code:check` also passed, and the pre-push patch-coverage gate reported 100% (66/66 lines). The worktree still has one uncommitted change that I did not make: the AISDLC-1500 task file status went from To Do to In Progress. I left it out of the commit for the orchestrator's finalize step. A ledger read from a remote ref is checked against the local main checkout, as before, so a ledger quoting files that a stale checkout does not yet have will still be refused.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
