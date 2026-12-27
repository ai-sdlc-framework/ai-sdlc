---
id: AISDLC-1788
title: 'fix(pipeline-cli): a planner-ordered round can resolve a rebase conflict'
status: Done
assignee: []
created_date: '2026-12-26'
labels:
  - hierarchy
  - pipeline
  - bug
priority: high
dependencies: []
references:
  - pipeline-cli/src/steps/05-build-dev-prompt.ts
  - pipeline-cli/src/next-step/init.ts
  - pipeline-cli/src/next-step/ship.ts
  - pipeline-cli/src/dispatch/resume.ts
  - pipeline-cli/src/dispatch/types.ts
  - pipeline-cli/src/hierarchy/reenter.ts
  - ai-sdlc-plugin/hooks/lib/resumed-round-fence.js
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** The documented route for a pull request with a semantic conflict (AISDLC-1454) is that the planner decides the resolution and hands it to the queued re-entry with `cli-dispatch reentry-note`. That round cannot carry it out:

- `buildDeveloperPrompt` in `05-build-dev-prompt.ts` tells every resumed developer "do NOT rebase, do NOT push" (AISDLC-1227), and gives the planner's note as data that changes no rule.
- Step 10.5 in `next-step/ship.ts` rebases, resolves mechanical conflicts only, and aborts on any other.

So the round fixes everything else, passes review, and stops at the same conflict. A further re-entry ends in the same place.

**Seen on 2026-12-26.** AISDLC-1760 (pull request 4106) had a queued note whose first step was the rebase, with the resolution per file. The round ended `failed`, cause `rebase-conflict`, with three commits that exist only in its worktree.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: AISDLC-1227 forbids the push, because a push of a ready pull request starts CI on a head with no verdict; a local rebase starts nothing, so the ban on it is wider than its reason. 2. Deleted: the rebase ban, only for a round ordered to resolve a conflict. 3. Simplified: one flag on the manifest, beside `rebaseOntoMain`; no new route or command. 4. Accelerated: nothing. 5. Automated: nothing.

- **Order.** `ResumeFeedback` gets a typed flag for "resolve the conflict with main". `reentry-note` and `reenter` with a note set it when the pull request conflicts with its base. It is never derived from the text of a note, and a round without a planner note never gets it.
- **Prompt.** With the flag, the resumed block tells the developer to fetch and rebase onto the target branch first, follow the planner's resolution, run the verifications, and stop with the file names when a conflict is not covered by the note. It still forbids the push and a new pull request. Without the flag the text does not change.
- **Push.** The guard in `resumed-round-fence.js` still denies the developer's push. Its message no longer forbids the ordered rebase. The pipeline pushes the rebased branch with the existing lease on the head recorded at Step 3.
- **Review.** The resolved branch goes through the normal reviewers; an approval from before the rebase does not carry over when the content changed.

## Acceptance Criteria

- [x] #1 A note attached with `reentry-note`, or sent with `reenter`, to a task whose pull request conflicts sets the flag on the manifest; a pull request without a conflict, and a round without a planner note, do not get it (tests).
- [x] #2 With the flag, the developer prompt orders the rebase and still forbids the push and a new pull request; without it, the prompt is unchanged (tests).
- [x] #3 Note text that asks for a rebase does not set the flag or change the prompt's rules (test).
- [x] #4 A developer push in a flagged round is still denied (test).
- [x] #5 With real git repositories, a flagged round whose developer resolved a semantic conflict passes Step 10.5 and is pushed with the lease; a remote head that moved since Step 3 is refused (test).
- [x] #6 A resolution that changes content runs the reviewers again before the push (test).
- [x] #7 The flag is cleared once the developer round has run, so a later round does not inherit it (test).
- [x] #8 `docs/operations/cli-hierarchy.md` describes the flag at the AISDLC-1454 entry.
- [x] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator ordered this task in the planner session on 2026-12-26.
- **Related.** AISDLC-1227 (a resumed round commits only), AISDLC-1454 (the planner's resolution note), AISDLC-1751 (`rebaseOntoMain`, which stops on a conflict), AISDLC-1760 (the stuck round).
- **Control.** The push guard, the lease check and the reviewers stay as they are. No knowledge entry covers this subject (`cli-context query` returned none).

## Final Summary

## Summary

A planner note on a task whose pull request conflicts now flags the round: the developer prompt orders the rebase but still forbids the push, and the pipeline pushes with a lease. The reported test failure did not reproduce, so no code changed and the head is still 593c9248e.

## Changes

- ai-sdlc-plugin/hooks/enforce-resumed-round.test.mjs
- docs/operations/cli-hierarchy.md
- pipeline-cli/src/cli/dispatch-reenter.ts
- pipeline-cli/src/cli/dispatch.test.ts
- pipeline-cli/src/cli/dispatch.ts
- pipeline-cli/src/dispatch/board.ts
- pipeline-cli/src/dispatch/resume.ts
- pipeline-cli/src/dispatch/types.ts
- pipeline-cli/src/hierarchy/reenter.ts
- pipeline-cli/src/next-step/init.test.ts
- pipeline-cli/src/next-step/init.ts
- pipeline-cli/src/next-step/next-step.test.ts
- pipeline-cli/src/next-step/next-step.ts
- pipeline-cli/src/next-step/ship.ts
- pipeline-cli/src/next-step/types.ts
- pipeline-cli/src/steps/05-build-dev-prompt.test.ts
- pipeline-cli/src/steps/05-build-dev-prompt.ts
- pipeline-cli/src/workflow/execute-host.ts
- reference/src/core/generated-schemas.ts
- spec/schemas/dispatch-manifest.v1.schema.json

## Design decisions

The feedback reported that the control-service and orchestrator tests failed. I ran the same command again (`pnpm -r --no-bail --filter '!./pipeline-cli' test`) and it exited 0, with control-service at 267 passed and orchestrator at 5539 passed, 2 skipped. pipeline-cli (14814 passed, 21 skipped), build, lint and format:check also passed.

The excerpt did not name the failing tests, so the cause is not confirmed. My inference is that they are load-sensitive: the machine's load average was about 33 during the rerun, and `control-service` `sampler.test.ts` also failed once in the earlier round and passed on rerun. This change touches neither package's source.

I made no new commit and did not rebase or push. The task file in the worktree still has the pipeline's uncommitted `status: In Progress` change, which I left as it was.

From the earlier round: AC 6 is tested by checking that the resolved head gets the `full` review decision. A pull request counts as conflicting when GitHub reports `DIRTY` or `CONFLICTING`. A `reenter --note` from the dispatch session counts as planner-ordered. If `reentry-note` cannot read the pull request, it attaches the note without the flag and warns on stderr. Beyond the ACs, Step 3 of a flagged round refuses a remote head holding work the worktree never had, so the lease cannot overwrite it.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29036 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
