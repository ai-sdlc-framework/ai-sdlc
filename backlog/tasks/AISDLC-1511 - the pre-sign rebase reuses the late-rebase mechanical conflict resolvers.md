---
id: AISDLC-1511
title: "The pre-sign rebase (Step 10.5) reuses the late-rebase mechanical conflict resolvers instead of failing on any conflict"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - fix
dependencies: []
references:
  - pipeline-cli/src/next-step/ship.ts
  - pipeline-cli/src/steps/11-late-rebase.ts
  - pipeline-cli/src/steps/land-prep.ts
---

## Description

Reported by the arcana-website planner (friction report item 20): after three approving reviews, Step 10 failed on a rebase conflict and the work stopped for a person.

`next-step/ship.ts:~140-215` (`preSignRebase`, Step 10.5) runs one plain `git rebase origin/<target>`; any conflict returns `kind: 'failed'` ("conflict resolution is the operator's"). The mechanical resolvers (`resolveChangelogConflict`, `resolveTestConflict`, `tryResolveFile` in `steps/11-late-rebase.ts:~219-360`) run only through `steps/land-prep.ts`. The same conflict that late-rebase would resolve fails the earlier step.

**Five-step review (requirements first).**
1. Question: the requirement is that the same conflict gets the same treatment wherever the pipeline rebases. This task does not change what the resolvers do.
2. Delete: the separate "any conflict fails" path in Step 10.5.
3. Simplify: on conflict, call `tryResolveFile` for each conflicted file, then `git rebase --continue`; fail as today only when a file stays unresolved, naming it. Changelog handling follows whatever `resolveChangelogConflict` does now; the policy question (release-please-owned strip versus adopter keep-both, friction items 6 and 7) is out of scope.
4. Accelerate: none.
5. Automate: Vitest with a test-addition conflict (resolved) and a semantic conflict (still fails, file named).

## Context

No knowledge entries matched (`cli-context query "pre-sign rebase conflict step 10"`). Related: AISDLC-818 (one rebase per run, kept), AISDLC-401 (CHANGELOG policy).

## Acceptance Criteria
- [ ] #1 Step 10.5 resolves conflicts that `tryResolveFile` resolves and continues the rebase.
- [ ] #2 An unresolvable conflict still returns `failed`, aborts the rebase cleanly and names the files.
- [ ] #3 Still one rebase per run (AISDLC-818).
- [ ] #4 No change to the resolvers' behavior.
- [ ] #5 Vitest covers resolved and unresolved cases; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
