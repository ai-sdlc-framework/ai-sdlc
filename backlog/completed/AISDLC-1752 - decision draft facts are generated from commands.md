---
id: AISDLC-1752
title: 'feat(pipeline-cli): the facts of a decision draft are generated from commands, with their ledger entries'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - decisions
  - pipeline-cli
  - decision-rubric
priority: medium
dependencies:
  - AISDLC-1748
references:
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/decisions/evidence-ledger.ts
  - ai-sdlc-plugin/skills/decision-rubric/SKILL.md
  - docs/operations/decision-authority.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: every fact of a decision is checked at its source by someone other than the author before it is asked or recorded (DEC-0442); that stands. That the author types those facts from memory does not: on 2026-12-25 six drafts needed two to three research rounds each, and the corrections were lookups (a merge time, the state of a task, how often a failure had happened before, the wording of a rule). 2. Deleted: hand-typed facts of the kinds a command can answer. 3. Simplified: the author names what to look up; a command writes the sentence and the ledger entry together. 4. Accelerated: the research agent checks reasoning and assumptions, not dates. 5. Automated: the lookups.

**Change.**

1. `cli-decisions evidence facts --out <dir> <item>...` takes items such as `pr:4021`, `task:AISDLC-1733`, `dec:DEC-0648`, `file:<path>#<text>`, `board:AISDLC-1733`, `run:<id>`. For each it reads the source (`gh`, the backlog, the catalog, the file, the board folders) and writes: one plain sentence with the values (state, times in UTC, title, where the task sits, the quoted line), and one ledger entry of the right kind with that source and `status: "checked"`.
2. The output is a `facts.md` block to paste into the draft's Evidence step, and a `ledger.json` holding those entries. An item whose source cannot be read fails the command; nothing is guessed.
3. The research agent still gets the whole draft, adds entries for every claim the block does not cover, and records assumptions. `evidence check` is unchanged and still re-reads each source.
4. The decision-rubric skill tells the author to use the command for every PR, task, record, file line and board state it cites, and to write only the problem, the options, the argument and the assumptions by hand.

## Acceptance Criteria

- [x] #1 Each item kind has a test with a stubbed source: the sentence and the entry carry the same values, and the entry passes `evidence check`.
- [x] #2 An unreadable or missing source fails the command and names the item.
- [x] #3 Times are printed in UTC with the date; a PR that is not merged says so.
- [x] #4 Run on the items of DEC-0647's final draft (PR #4021, #4019, #3222, #3751, #3923, AISDLC-1474, AISDLC-1744), the block states what the checked ledger `.ai-sdlc/decisions/evidence/DEC-0647.json` states; the PR body shows both.
- [x] #5 The skill text names the command and the item kinds.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "isn't this mostly a deterministic workflow process couldn't we automate the majority of it?" and, on the proposal, "Okay, file those tasks".
- **Dependency on AISDLC-1748.** Order only: both change the ledger code.
- **Records.** DEC-0442 (facts are checked by a separate agent), DEC-0468 (the planner answers class a and b with a passing ledger).
- **Knowledge store.** `cli-context query "decision automation late-pr alarm planner notice evidence draft"` returned no entries on 2026-12-25.

## Final Summary

## Summary

Added `cli-decisions evidence facts --out <dir> <item>...` for pr, task, dec, file, board and run items. It writes `facts.md` and a `ledger.json` of checked entries, and writes nothing if any source cannot be read. The decision-rubric skill and the decision-authority doc now name the command; draft PR #4215 is open.

## Changes

- pipeline-cli/src/decisions/evidence-facts.ts
- pipeline-cli/src/decisions/evidence-facts.test.ts
- pipeline-cli/src/cli/decisions.ts
- ai-sdlc-plugin/skills/decision-rubric/SKILL.md
- docs/operations/decision-authority.md

## Design decisions

build, test, lint, format:check and dark-code:check passed before the rebase onto origin/main. After the rebase only a pipeline-cli build was run; the pre-push gate passed with 100% patch coverage on the diff.

AC 4: the PR body shows the generated block next to the DEC-0647 ledger entries. AISDLC-1744 was To Do when that ledger was written and is Done now, so the block states Done. Claims taken from PR bodies or file lines (for example the AISDLC-1744 criterion) appear only as far as titles say them; the rest needs `file:` items or the research agent.

Choices to check: a `file:` text found on more than one line is refused; `ledger.json` holds only `schemaVersion` and `entries`, and the research agent adds the rest.

The task file in the worktree still has an uncommitted status change to In Progress that I did not make. I left it out of the commit for finalize to handle.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (446 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
