---
id: AISDLC-1506
title: "The planner resolves class (a)/(b) RFC Open Questions with the decision rubric; only class (c) goes to the operator (DEC-0468)"
status: Done
priority: high
labels:
  - governance
  - plugin
  - docs
dependencies: []
references:
  - CLAUDE.md
  - ai-sdlc-plugin/commands/planner.md
  - ai-sdlc-plugin/hooks/lib/question-gate.js
  - ai-sdlc-plugin/skills/rfc-oq-walkthrough/SKILL.md
  - ai-sdlc-plugin/skills/decision-rubric/SKILL.md
  - docs/operations/decision-authority.md
  - docs/operations/agent-governance-reference.md
  - docs/operations/cli-hierarchy.md
  - docs/operations/developer-agent-reference.md
---

## Description

Operator ruling DEC-0468 (2026-12-04, option `planner-by-class`; filed in PR #3296, must be on `main` before this merges): RFC Open Questions go to the planner, which answers them with the `decision-rubric` skill in autonomous mode and a passing evidence ledger when the question is class (a) or (b) under the decision-authority table. Class (c) (legal, money, credentials, operator-identity actions, dependency limits) still goes to the operator. Every resolution is a decision record and appears in the operator digest for reverse or OK (DEC-0437). Developer subagents and executors still never resolve an Open Question: they escalate (AISDLC-298 unchanged for them), and the escalation now routes to the planner.

Today the rule "only the operator resolves an Open Question" is stated in: `CLAUDE.md:48` ("Resolution is exclusively the operator's role"), `ai-sdlc-plugin/commands/planner.md:27` (Hard rule), `ai-sdlc-plugin/hooks/lib/question-gate.js:~10` (an OQ question skips checks 2 and 3 and is never offered to a judgment), `docs/operations/decision-authority.md:48`, `agent-governance-reference.md`, `cli-hierarchy.md`, `developer-agent-reference.md`, and the `rfc-oq-walkthrough` skill boundary (line ~12: resolutions only from an operator answer).

**Five-step review (requirements first).**
1. Question: the requirement is "an Open Question is resolved with the rubric's rigour and an audit trail", not "by the operator". The operator stays the authority for class (c) and reviews everything else through the digest.
2. Delete: the operator-only clause in each surface above.
3. Simplify: reuse what exists: the class table, `decision.reversibility`, the evidence ledger gate (`checkOqResolutionMarkers` in `scripts/check-rfc-docs.mjs` already requires `Evidence:` on a new resolution marker), the delivered digest.
4. Accelerate: none.
5. Automate: question-gate tests.

## Context

No knowledge entries matched (`cli-context query`). Records: DEC-0468, DEC-0437, DEC-0438, DEC-0039 (decision authority), AISDLC-298, AISDLC-703.

## Acceptance Criteria
- [x] #1 `planner.md` "Hard rule: Open Questions" says: the planner resolves class (a)/(b) Open Questions through `decision-rubric` in autonomous mode with a passing evidence ledger, records each as a decision (`cli-decisions add --file --pr` then `answer`), writes the `**Resolution:**` block citing the DEC and the ledger, and sends only class (c) questions to the operator. Generated/synced copies of the command are updated by the usual script.
- [x] #2 `CLAUDE.md` "OQ resolution prohibition" keeps the developer-subagent prohibition and replaces "Resolution is exclusively the operator's role" with "resolution is the planner's (class a/b, DEC-0468) or the operator's (class c)"; `scripts/check-claude-md-size.test.mjs` still passes.
- [x] #3 `question-gate.js`: in a planner session, an Open Question question goes through check 3 like any other: class (a)/(b) is denied with "resolve this yourself with the decision rubric (DEC-0468)"; a class (c) marker is never denied. The deny follows the existing shadow/enforce state of the `decision.reversibility` judgment. Unattended sessions are still denied (check 1). Tests cover OQ class (a), OQ class (c), and an executor session.
- [x] #4 `rfc-oq-walkthrough` SKILL.md gains an autonomous mode: phases run without `AskUserQuestion` for class (a)/(b) questions, each resolution cites its DEC and ledger, class (c) questions are asked of the operator; the boundary paragraph names DEC-0468.
- [x] #5 `decision-authority.md`, `agent-governance-reference.md`, `cli-hierarchy.md` and `developer-agent-reference.md` state the new rule once each (no operator-only wording remains: `git grep -n -i -E "only the operator resolves|resolved only with the operator|exclusively the operator"` returns only historical fixtures and RFC history).
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

No new commit was needed. The failing scripts/vitest-parent-death.test.mjs ('busy worker outlived its parent') passed in isolation and in the full run, so it was a timing flake under load.

## Changes

- (none)

## Design decisions

Nothing in this branch's diff touches vitest or parent-death code. node --test scripts/vitest-parent-death.test.mjs passed twice; a full pnpm test exited 0. No changes made; worktree clean at HEAD.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
