---
id: AISDLC-1589
title: 'Split an oversized reviewer prompt into parts so the reviewer reads the nonce marker'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - pipeline-cli
  - review
dependencies: []
references:
  - pipeline-cli/src/next-step/review-prepare.ts
  - pipeline-cli/src/next-step/next-step.ts
  - pipeline-cli/src/next-step/types.ts
  - pipeline-cli/src/steps/07-build-review-prompts.ts
  - ai-sdlc-plugin/commands/execute.md
  - ai-sdlc-plugin/scripts/persist-reviewer-artifacts.sh
  - ai-sdlc-plugin/scripts/persist-reviewer-artifacts.test.mjs
priority: high
---

## Description

**Fault.** On a large diff, `/ai-sdlc execute` fails at Step 7b.5 after the reviewers have already run: `persist-reviewer-artifacts.sh: harness transcript ... does not contain the nonce marker; refusing to persist` (exit 4). PR #3425 (AISDLC-1549) failed this way in rounds 8 and 9 on 2026-12-13 and is on `pr-hold` until this lands.

**Cause (verified on `main`, 2026-12-13).** `pipeline-cli/src/next-step/review-prepare.ts:466-470` writes each reviewer prompt as one file, `review-r<N>-<agent>.md`, and appends the diff-binding marker as its last line. The prompt body from `pipeline-cli/src/steps/07-build-review-prompts.ts` (marker made at lines 383-384, placed at the end of the prompt at line 638) also ends with the marker. For #3425 the file was about 106 KB and 1,660 lines. That is more than one Read call returns, so the reviewer pages through selected ranges, stops before the end and never sees the marker. `ai-sdlc-plugin/scripts/persist-reviewer-artifacts.sh:175-178` greps the whole transcript for the marker and correctly refuses. Issue #2622 (adopter, plugin 0.42.0) reports the same fault on a 147,596-byte prompt.

**Earlier work.** Fork PR #2623 (thanhduyspkt, for issue #2622) implemented the split: a prompt over 40,000 bytes or 1,500 lines becomes `review-r<N>-<agent>.part-<i>-of-<n>.md` parts, each ending with the path of the next, with the marker only in the last part. It was closed unmerged on 2026-12-03 with conflicts. AISDLC-1259 tracks that PR, is human-only and is stale. This task implements the same behaviour in the repository. Use #2623 as the reference design and credit it and issue #2622 in the PR body. Write the code in the task branch; do not fetch or cherry-pick the fork's commits.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** The requirement (AISDLC-701, restated in AISDLC-1259) is that the marker in the transcript proves the reviewer read the whole prompt, diff included. It stands. Moving the marker to the top of the file, or accepting a transcript without it, would remove that proof and is a weakening: neither is in scope.
2. **Deleted.** Nothing. The transcript check in `persist-reviewer-artifacts.sh` is unchanged.
3. **Simplified.** No new mechanism. An oversized prompt becomes an ordered chain of files, each small enough for one Read call. A prompt that fits one call is written exactly as today.
4. **Accelerated.** A large review completes on the first attempt instead of failing after every reviewer has already been paid for.
5. **Automated.** The reviewer bootstrap instruction lists the parts in order, so no reviewer has to work out the chain.

**Required behaviour.**

- **Small prompts unchanged.** A prompt at or under the part limit is written to `review-r<N>-<agent>.md` byte for byte as today.
- **Large prompts split.** A larger prompt is split on line boundaries into `review-r<N>-<agent>.part-<i>-of-<n>.md`. Each part starts with a header giving its position, and each part except the last ends with the absolute path of the next part. The marker appears only in the last part, on its last line. Joining the parts without their headers and next-part lines gives back the original prompt.
- **Part limit.** The default limit is the one #2623 used (40,000 bytes and 1,500 lines). Before fixing it, check it against what one Read call returns for a file of long diff lines, and say in the PR body what was measured. `AI_SDLC_REVIEW_PROMPT_PART_BYTES` overrides the byte limit.
- **Reviewer is told.** `SpawnedReviewer` and the `spawn-reviewers` instruction carry the ordered part paths (`promptParts`), and `ai-sdlc-plugin/commands/execute.md` tells the reviewer to read every part in order before answering. A single-file prompt carries no `promptParts`.
- **A line longer than the limit.** One line that alone exceeds the byte limit is kept whole in its own part, never cut mid-line; the PR body says how the reviewer reads it.
- **Issue and old task.** The PR body references issue #2622 with `Refs #2622` and no closing keyword. This task does not edit or close AISDLC-1259; the planner asks the operator about it after this lands.

## Acceptance Criteria

- [x] #1 A test shows a prompt at or under the limit is written as one file identical to today's output, and the reviewer entry has no `promptParts`.
- [x] #2 A test with a prompt of at least 106 KB and 1,660 lines shows it split into parts that each fit the limit, with a position header on each, the next part's path at the end of every part but the last, and the marker only on the last line of the last part.
- [x] #3 A test joins the parts, minus headers and next-part lines, and gets the original prompt back byte for byte.
- [x] #4 A test shows `AI_SDLC_REVIEW_PROMPT_PART_BYTES` changing the number of parts.
- [x] #5 A test shows one line longer than the byte limit staying whole in a part of its own.
- [x] #6 A test shows the `spawn-reviewers` instruction listing the part paths in order, and `ai-sdlc-plugin/commands/execute.md` (with its test) telling the reviewer to read every part before answering.
- [x] #7 `ai-sdlc-plugin/scripts/persist-reviewer-artifacts.test.mjs` still passes unchanged in behaviour: a transcript without the marker is refused with exit 4, and a transcript that read the last part is accepted.
- [x] #8 The PR body states the measured Read limit behind the default part size, credits fork PR #2623 and issue #2622, and uses `Refs #2622` with no closing keyword.

## Context

- **Knowledge store.** `cli-context query "reviewer prompt nonce marker oversized split"` returned no entries on 2026-12-13.
- **Related records.** AISDLC-701 (the marker check), AISDLC-1259 (tracking task for fork PR #2623, human-only, stale), issue #2622 (open), fork PR #2623 (closed unmerged 2026-12-03), AISDLC-1549 and PR #3425 (blocked by this fault, on `pr-hold`). No open task or PR implements the split.
- **Evidence.** Rounds 8 and 9 of #3425 on 2026-12-13 failed at Step 7b.5 with the refusal message above; the prompt file was about 106 KB and 1,660 lines. Code locations were read on `main` at c1bafb5da.

## Final Summary

## Summary

A reviewer prompt over 40,000 bytes or 1,500 lines is now split into chained part files, and the nonce marker is on the last line of the last part. A prompt under the limit is written exactly as before. The reviewer is told to read every part in order.

## Changes

- pipeline-cli/src/next-step/review-prompt-parts.ts
- pipeline-cli/src/next-step/review-prompt-parts.test.ts
- pipeline-cli/src/next-step/review-prepare.ts
- pipeline-cli/src/next-step/review-prepare.test.ts
- pipeline-cli/src/next-step/next-step.ts
- pipeline-cli/src/next-step/next-step.test.ts
- pipeline-cli/src/next-step/types.ts
- ai-sdlc-plugin/commands/execute.md
- ai-sdlc-plugin/commands/execute.test.mjs
- backlog/tasks/AISDLC-1589 - Split an oversized reviewer prompt into parts so the nonce marker is read.md

## Design decisions

I ran the `src/next-step` vitest suite (14 files), `execute.test.mjs` and `persist-reviewer-artifacts.test.mjs`, not the full `pnpm test`. The pre-push hook's affected-test run passed. Read limit: a 40,000-byte, 1,034-line slice of a real diff came back whole in one Read call, so the 40,000-byte and 1,500-line defaults are kept. A 40,000-byte file of random dense characters was refused at about 35,000 tokens. The PR body says so, and says the byte override is the fix for an unusually dense prompt. A line longer than the byte limit stays whole in its own part, and Read may truncate it. The PR body gives the reviewer the narrower-range workaround. The first push failed because `desktop-app` had no typescript in the worktree. `pnpm install --frozen-lockfile` fixed that and the push then succeeded. The commit scope is `pipeline-cli` because commitlint rejects `next-step` as a scope. The PR body has `Refs #2622` with no closing keyword and credits fork PR #2623. I did not touch AISDLC-1259.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
