---
id: AISDLC-1503
title: "pr-hold adds and removes the ai-sdlc/hold label through the REST API; status flags a hold on a merged or closed PR"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - hierarchy
  - fix
dependencies: []
references:
  - pipeline-cli/src/hierarchy/pr-hold.ts
  - pipeline-cli/src/steps/11-push-and-pr.ts
  - pipeline-cli/src/orchestrator/loop.ts
  - pipeline-cli/src/hierarchy/status.ts
  - docs/operations/cli-hierarchy.md
---

## Description

Reported by the arcana-website planner (plugin 0.49.0): `cli-hierarchy pr-hold 677` fails because `gh pr edit` goes through GraphQL and hits "Projects (classic) is being deprecated ... (repository.pullRequest.projectCards)". With park deleted (DEC-0467, AISDLC-1502), the `ai-sdlc/hold` label is the one per-PR "stop landing" control and the only hold that every checkout and the merge gate see, so it must work. Arcana also had six PRs (#709-713, #717) labelled minutes after they merged.

**Five-step review (requirements first).**
1. Question: the requirement (AISDLC-1386) stands: a person or the planner can stop one ready PR from landing.
2. Delete: the `gh pr edit` GraphQL path for labels.
3. Simplify: `gh api -X POST repos/{owner}/{repo}/issues/<n>/labels -f labels[]=ai-sdlc/hold` and `gh api -X DELETE repos/{owner}/{repo}/issues/<n>/labels/ai-sdlc%2Fhold`.
4. Accelerate: none.
5. Automate: unit tests on the argv built.

Same `gh pr edit` call shape exists at `pipeline-cli/src/steps/11-push-and-pr.ts:~563` and `pipeline-cli/src/orchestrator/loop.ts:~3198`; switch any label edits there too (PR body edits may stay on `gh pr edit` unless they hit the same error).

## Context

No knowledge entries matched (`cli-context query "pr-hold label gh pr edit"`). Records: AISDLC-1386, AISDLC-1385, DEC-0467.

## Acceptance Criteria
- [ ] #1 `pr-hold` (`pr-hold.ts:~42-50`) adds and removes the label through the REST issues-labels API, not `gh pr edit`; refuses a merged or closed PR with a message naming its state.
- [ ] #2 Label edits in `11-push-and-pr.ts` and `pipeline-cli/src/orchestrator/loop.ts` use the same REST path.
- [ ] #3 `cli-hierarchy status` prints one line per PR carrying `ai-sdlc/hold` with its age, and flags a held PR that is merged or closed as stale.
- [ ] #4 `docs/operations/cli-hierarchy.md` has one table of the stopping controls left after DEC-0467: `ai-sdlc/hold` label (stops landing, all checkouts), `cli-hierarchy hold` (drain pause: stops claims and relaunches, never landing), draft (stops landing only when converted by a person), with who may set and clear each.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
