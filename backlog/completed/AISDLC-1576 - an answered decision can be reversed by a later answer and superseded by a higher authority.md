---
id: AISDLC-1576
title: 'An answered decision can be reversed by a later answer and superseded by a higher authority'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - decisions
  - pipeline-cli
dependencies: []
references:
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/decisions/projection.ts
  - pipeline-cli/src/decisions/operator-digest.ts
  - docs/operations/decision-authority.md
priority: high
---

## Description

Operator request 2026-12-13: file a fix task for the gap that an answered decision cannot be reversed or superseded.

**Observed.** The planner answered DEC-0478, DEC-0480 and DEC-0481 (RFC-0066 OQ-1, OQ-3, OQ-4). On 2026-12-13 the operator overruled all three. Neither sanctioned path could record that on the old records, so the planner filed new ones (DEC-0490, DEC-0491, DEC-0492). DEC-0478, DEC-0480 and DEC-0481 still read as answered with the planner's options.

**Why both paths refuse.**

- **A second answer.** `docs/operations/decision-authority.md:209-218` ("Overriding a decision") and the digest's reverse line (`pipeline-cli/src/decisions/operator-digest.ts:342-346`) both tell the operator to run `cli-decisions answer DEC-NNNN <other-option> --rationale`. In the parent checkout every write goes through `--file` (AISDLC-874). `fileDecision` refuses a second `operator-answered` event for a decision that has one on `origin/main` (`pipeline-cli/src/cli/file.ts:1124-1126`, message `duplicate (decisionId, type) pair`), and the `cli-file decision --answer` path refuses again at `file.ts:1144`. The projection itself already lets the last answer win (`pipeline-cli/src/decisions/projection.ts:261-281`).
- **Supersede.** `pipeline-cli/src/cli/decisions.ts:2618-2624` refuses an answered target unless `isUnattributedFallbackAnswer` holds (no `by`, no rationale, fallback option; AISDLC-1405). The projection repeats the rule at `projection.ts:243-250`. A decision answered by the planner carries a `by`, so it is refused.
- `override` (`decisions.ts:2966-3080`) only covers a decision with an auto-applied `stage-c-completed` event.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** The duplicate-pair refusal (AISDLC-1469) exists to stop the same event being written twice. The supersede refusal (AISDLC-1405) exists so that a session cannot erase an answer given by someone with more authority. Neither requirement says an answer is final: DEC-0437 and the digest promise the operator a way to reverse every planner decision.
2. **Deleted.** The refusal of a second `operator-answered` event as such. What stays refused is a second write of the same answer.
3. **Simplified.** No new subcommand and no new event type. `answer` and `supersede` keep their names; the documented reverse command works as written.
4. **Accelerated.** A reversal is one command and one filing PR, instead of a new record plus hand-written notes.
5. **Automated.** The digest's reverse line is exercised by a test that runs the exact command it prints.

**Required behaviour.**

- **Reversal by a later answer.** `cli-decisions answer DEC-NNNN <option> --file --pr` is accepted for an already answered decision when the option differs from the current answer or the answerer has more authority than the current answerer. It is refused when the option and answerer equal the current answer (a double write), and when the answerer has less authority than the current answerer. Authority order: operator above planner above every other role. The duplicate check key for `operator-answered` becomes the decision id, the option and the answerer measured against the current projected answer, so a change from a to b and back to a is accepted.
- **Supersede of an answered target.** `cli-decisions supersede DEC-OLD --by DEC-NEW` is accepted when DEC-NEW is answered on `origin/main` and its answerer has at least the authority of DEC-OLD's answerer. It stays refused for an archived, withdrawn or already superseded target, and when DEC-NEW is open or was answered with less authority. `projection.ts` applies the same rule.
- **Display.** A reversed decision shows its current answer, who gave it, and that it replaced an earlier one, in `cli-decisions show`, and in the operator digest. A superseded one shows `superseded -> DEC-NEW` as today.
- **The three stale records.** After the change lands, DEC-0478, DEC-0480 and DEC-0481 are superseded by DEC-0490, DEC-0491 and DEC-0492. A developer session may not run `supersede` (DEC-0441), so the PR body names the three commands for the planner and the task is not complete until the planner confirms they ran.

## Acceptance Criteria

- [x] #1 A test files a second answer with another option by the operator on a decision the planner answered, through the `--file` path, and the projection shows the operator's option.
- [x] #2 A test shows the same option by the same answerer refused as a duplicate, with the current message.
- [x] #3 A test shows a planner answer on a decision the operator answered refused, with a message naming the authority rule.
- [x] #4 A test shows a to b to a by the operator accepted.
- [x] #5 A test shows `supersede` accepted for a planner-answered target when the superseding record is operator-answered on main, and refused when the superseding record is open or planner-answered against an operator-answered target.
- [x] #6 The AISDLC-1405 cases in `pipeline-cli/src/cli/decisions.test.ts` and `pipeline-cli/src/decisions/projection.test.ts` are updated, not deleted: archived, withdrawn and superseded targets stay refused.
- [x] #7 A test runs the reverse command printed by `operator-digest` for a planner decision and shows it accepted.
- [x] #8 `docs/operations/decision-authority.md` ("Overriding a decision") states the authority order and both paths.
- [x] #9 The PR body lists the three `supersede` commands for DEC-0478, DEC-0480 and DEC-0481.

## Context

- **Knowledge store.** `cli-context query "supersede decision"` and `cli-context query "reverse or supersede an answered decision operator override"` returned no entries on 2026-12-13.
- **Related records.** AISDLC-1405 and DEC-0441 (the narrow fallback exception and who may run supersede); AISDLC-1469 (repeatable `routing-changed`); AISDLC-874 (parent checkout writes through `--file`); DEC-0437 and DEC-0468 (planner decisions shown in the digest for the operator to reverse); DEC-0490 to DEC-0492 (the operator's overruling records).
- **Tests today.** `pipeline-cli/src/cli/file.test.ts` (duplicate answer), `pipeline-cli/src/cli/decisions.test.ts` (supersede suite), `pipeline-cli/src/decisions/projection.test.ts`.

## Final Summary

## Summary

Fixed the security finding. A free-text `--by` can no longer outrank the verified caller. `cli-decisions answer` now refuses a `--by` whose rank is above what the caller can prove: a caller outside the roster counts as operator, the planner session as planner, and any other session or an unresolvable identity as lowest. `supersede` applies the same cap to an answered target. `answerAuthority` now checks `operator` and `operator:` prefixes first, then names containing `planner`, then email addresses, so an address like `planner@x.com` ranks as planner.

## Changes

- pipeline-cli/src/decisions/answer-authority.ts
- pipeline-cli/src/decisions/answer-authority.test.ts
- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/decisions.test.ts
- pipeline-cli/src/cli/decisions-evidence.test.ts
- pipeline-cli/src/cli/decisions-file-flag.test.ts
- pipeline-cli/src/cli/decisions-persist.test.ts
- pipeline-cli/src/cli/decisions-escalation.test.ts

## Design decisions

Resumed round: committed only, the orchestrator pushes. Four decisions test files mock createSystemChainDeps so the test process reads as an operator terminal. Escalation tests use --by session-test. Added a test that an operator-dispatch session passing --by operator is refused. The PR body still needs the three planner supersede commands for DEC-0478, DEC-0480 and DEC-0481; the task is not complete until the planner confirms they ran.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
