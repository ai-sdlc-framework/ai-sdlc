---
id: AISDLC-1501
title: "cli-decisions withdraw closes a moot decision without inventing an option or a superseder"
status: Done
priority: medium
labels:
  - pipeline-cli
  - decisions
  - feature
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - docs/operations/decision-authority.md
---

## Description

Requested by the ai-sdlc-enterprise planner (pipeline-cli 0.49.0). Two of their decisions have gone moot and have no options. DEC-0004 is a rotation escalation for an executor that no longer exists. DEC-0060 is about Actions billing, which has since been fixed. They can't be closed:

- `resolve` and `answer` need a declared option.
- `supersede` requires `--by DEC-NNNN` (AISDLC-1162). Nothing overruled either decision, so citing an unrelated one would falsify the audit trail.

On main the subcommands are `answer`, `resolve`, `supersede`, `override`, `extend`, `auto-expire` and `promote-expired`. None closes a decision as moot.

**Five-step review (requirements first).**
1. Question: the requirement is "a decision that no longer needs answering can be closed truthfully, with a reason and an actor, and the operator can see that it happened". Making `--by` optional on `supersede` would blur two meanings: overruled by another decision, and moot. A separate verb keeps the audit trail honest.
2. Delete: no new routing, no new state machine beyond one closed state.
3. Simplify: add `cli-decisions withdraw <id> --reason <text> --actor <id>`. It appends one `decision-withdrawn` event. The projection shows the decision as closed (`withdrawn`), and it no longer counts as open in `list`, digests or the dispatch tick. It supports `--file --pr` like `supersede`, including the AISDLC-1388 append path for a decision that is still on its add PR. It refuses an answered, archived, superseded or already-withdrawn decision, and an unknown id.
4. Accelerate: `operator-digest` lists every withdrawal since it was last marked, with the actor and reason. The operator sees each one and can reverse it by re-adding.
5. Automate: none.

## Acceptance Criteria
- [x] #1 `withdraw <id> --reason --actor` appends a `decision-withdrawn` event. The decision projects as withdrawn and leaves every open list (`list`, `operator-digest` pending section, dispatch tick). Tests cover a decision with options and one with an empty option list.
- [x] #2 It refuses an answered, archived, superseded or already-withdrawn decision, and an unknown id. Tests cover each.
- [x] #3 `--file --pr` files the event as `ai-sdlc/file-<dec>-withdrawn-<hhmm>`, and the AISDLC-1388 append path works for a decision still on its add PR. Tests cover both.
- [x] #4 `operator-digest` lists withdrawals with actor and reason.
- [x] #5 `docs/operations/decision-authority.md` documents `withdraw` versus `supersede`.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Rebased AISDLC-1501 onto origin/main. The one conflict was in pipeline-cli/src/cli/file.ts, and I kept both sides: AISDLC-1499's mainCarries and appendLanded, and the withdraw changes (BRANCH_KINDS and assertStateAllows). One test expectation changed to match. I did not push, and I skipped the two optional review minors.

## Changes

- pipeline-cli/src/cli/file.ts
- pipeline-cli/src/cli/decisions-file-flag.test.ts

## Design decisions

The first conflict-resolution attempt failed because BSD sed rejected `-i -e`, so the first rebased commit (ae7b53235) still contains conflict markers in file.ts. I continued the rebase before checking. The follow-up commit a7e0a32d6 removes the markers, so the branch tip is clean, but ae7b53235 does not compile on its own. Squashing the two would avoid that, but I did not rewrite history. After AISDLC-1499, the withdraw --file test saw an extra `gh pr view` call, so I changed the expected calls in decisions-file-flag.test.ts to ['pr create', 'pr list', 'pr view']. The pnpm test background run exited 0, but I did not see its summary line; the pipeline-cli vitest run passed 2023 tests after that fix. I did not push; the orchestrator pushes. The pipeline must re-sign and lease-push, since the SHAs changed. I made no CHANGELOG changes. The optional minors (a) and (b) are not done.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers; review-full)

## Follow-up

(none)
