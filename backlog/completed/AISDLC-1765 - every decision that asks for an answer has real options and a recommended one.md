---
id: AISDLC-1765
title: 'feat(pipeline-cli): every decision that asks for an answer has real options and a recommended one'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - decisions
  - desktop-app
priority: high
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/decisions/event-log.ts
  - pipeline-cli/src/decisions/decision-record.ts
  - pipeline-cli/src/decisions/projection.ts
  - desktop-app/src/views/DecisionsView.tsx
  - ai-sdlc-plugin/skills/decision-rubric/SKILL.md
---

## Description

**Problem.** The operator opened the 11 open RFC questions on the Decisions screen on 2026-12-25 and found no recommended option on any of them, then asked that decisions require one.

**Cause 1, nothing requires it.** `cli-decisions add` has an optional `--recommended`, `cli-decisions escalate` has no such flag, and `recommendedOptionId` is optional in `makeDecisionOpenedEvent`. Of the 222 decisions opened from 2026-12-01 to 2026-12-25, 119 have no recommended option.

**Cause 2, stand-in options.** `open-rfc-questions` opens each record with two fixed options, `opt-answer` ("Answer it in the RFC's walkthrough.") and `opt-defer`. Research later finds the real options and recommends one, but no command can put them on the open record. `evidence attach --recommend` accepts only an option the record already has, so the real options stay in the draft text.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a decision without a recommendation leaves the whole analysis to the person who answers, so the rule stands. It cannot hold before the research is done, and a made-up recommendation is worse than none, so an unresearched RFC question is the one open state without one. 2. Deleted: the stand-in options `opt-answer` and `opt-defer` as something the operator can pick. 3. Simplified: one check where records are created, not one in each command. 4. Accelerated: research puts the options, the recommendation and the reason on the record in one command. 5. Automated: the command refuses, so no prompt text has to remind an agent.

- **One check at creation.** A new decision must name a recommended option that is one of its options, with a reason. `makeDecisionOpenedEvent` takes both as required input, so each caller in the framework states its own. The check applies to new records only; events already in the log are read as today.
- **Commands.** `add` refuses without `--recommended` and `--reason`. `escalate` gets both flags and refuses without them. The message names the missing flag.
- **Two exceptions, named in code.** Historical import records decisions already made. `open-rfc-questions` opens a record that is marked as awaiting research.
- **Awaiting research.** Such a record has no options to choose from. The Decisions screen says that it needs research and offers the research request that exists today. The free-text answer stays available.
- **Research completes the record.** `evidence attach` takes repeated `--option id:description`, which replaces the options of an open decision, and records an event so the earlier options stay in the log. For a record that awaits research or still has the two stand-in options, `--option`, `--recommend` and `--reason` are required. A closed decision is refused, as today.
- **Prompts and docs.** The decision-rubric skill, the prompts that call `add` or `escalate`, and `docs/operations/decision-authority.md` show the required flags.

**Not in this task.** The planner puts the real options and recommendations on DEC-0661 to DEC-0664, DEC-0665, DEC-0669 to DEC-0673 and DEC-0681 with the new command after this lands. Closed decisions are not changed. No decision is answered and no RFC question is resolved here.

## Acceptance Criteria

- [x] #1 `add` and `escalate` each exit non-zero and write no event when the recommended option or the reason is missing, or when the option is not declared (tests).
- [x] #2 Every framework caller of `makeDecisionOpenedEvent`, except the two named exceptions, passes a recommended option and a reason; leaving one out fails the type check.
- [x] #3 A log with old records that have no recommended option projects to the same decisions as before the change (test).
- [x] #4 `open-rfc-questions` opens records that await research and have no stand-in options (test).
- [x] #5 `evidence attach` with `--option`, `--recommend` and `--reason` replaces the options of an open decision, sets the recommendation and keeps the earlier options in the log; it also works on a record with the two stand-in options (tests).
- [x] #6 `evidence attach` without them is refused for a record that awaits research or has the stand-in options (test).
- [x] #7 The Decisions screen marks the recommended option with its reason, and shows a record that awaits research as needing research, with the research request and free-text answer available (tests).
- [x] #8 The decision-rubric skill, the affected prompts and `docs/operations/decision-authority.md` show the required flags.
- [x] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator request in the planner session, 2026-12-25.
- **Related.** AISDLC-1447 (`--recommended`), AISDLC-1661 (`evidence attach`), AISDLC-1662 (research request), AISDLC-1700 (`open-rfc-questions`), AISDLC-1744 (option effects, checked against the options of the record), AISDLC-1764 (same screen and same CLI file).
- **Counts.** Read with `listDecisionsPage` on 2026-12-25 over the records with `metadata.created` from 2026-12-01.

## Final Summary

## Summary

Rebased the two AISDLC-1765 commits onto origin/main (1ae574073), keeping both `--structure` and `--option` on `evidence attach`. Fixed the handler so `--structure` is checked against the replacement options when `--option` is given, and added a test that uses all four flags in one call. Committed locally, not pushed.

## Changes

- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/decisions-evidence.test.ts

## Design decisions

Deviation: the round's standing instruction said not to rebase, but the feedback asked for this rebase conflict to be resolved, which only a rebase can do. I rebased locally and did not push. The remote branch is still at dc494bb52, so the pipeline push step needs a force-with-lease push. HEAD is 301022fdf (the review ledger commit, formerly 9161b84e4, preserved). The feature commit is now ea61e9ade.

The text merge alone did not make the two features work together: the structure block was checked against the decision's old options, so a block describing the new `--option` ids would have been refused. This was a wiring gap, not a contradiction. The fix and its test are folded into ea61e9ade, not a separate commit, so reviewers approved dc494bb52 without this change and may want to look at it (`pipeline-cli/src/cli/decisions.ts`, the `recordOptions` scope in `evidence attach`).

The build regenerated `reference/src/core/generated-schemas.ts` and left the tree clean, so the merged file matches the generator. The full `pnpm test` run exited 0, including 14585 pipeline-cli tests and 4153 script and hook tests with no failures.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (28738 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
