---
id: AISDLC-1490
title: "handoff write keeps exactly one generated block and leaves RESUME HERE on its own line"
status: Done
priority: high
labels:
  - pipeline-cli
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/hierarchy/handoff.ts
  - pipeline-cli/src/hierarchy/handoff-proof.ts
  - docs/operations/cli-hierarchy.md
---

## Description

Reported by the enterprise planner on 0.48.0, and still present on main (0.49.0). A planner rotation succeeded, but dispatch still opened a false "handoff unproven" decision. Their handoff file had two `<!-- ai-sdlc-handoff:begin -->`/`end` blocks, and the rotation proof counted zero `## RESUME HERE` headings. The operator repaired the file by hand.

What the code does on main:

- `splice()` (`pipeline-cli/src/hierarchy/handoff.ts:391-407`) looks only at the first begin marker and the first end marker. When an end marker comes before the first begin marker, for example a stray end marker left in the notes, it prepends a new block instead of replacing the old one. Every later write adds another block, so the blocks pile up.
- `resumeBlocks()` (`pipeline-cli/src/hierarchy/handoff-proof.ts:36-53`) treats only the first marker pair as generated. A second generated block counts as operator notes. A `## RESUME HERE` heading that ends up inside or between the extra blocks is miscounted.
- When it rewrites, `splice()` puts the new block in front of `existing.slice(end + HANDOFF_END.length)` and adds no line break. Text that was glued to the old end marker, such as a `## RESUME HERE` heading on the marker's line, stays on the end marker's line. A line-start heading check then misses it.

Two of the reporter's claims are already fixed on main. Transcript excerpt lines are escaped and fenced (`transcript-recall.ts:81-90, 461-467`). The proof already counts only headings outside the generated block. This task covers the duplicate-block and missing-line-break cases only.

**Five-step review (requirements first).**
1. Question: the requirement is "a handoff file holds exactly one generated block, and the `## RESUME HERE` heading always starts its own line". Both are true after a normal write. They break only when the file is already malformed, and in that case `handoff write` should repair it, not make it worse.
2. Delete: no new marker format, no migration step, no config.
3. Simplify: `splice()` removes every begin/end pair and any unpaired marker, then writes one block where the first one was (or after the frontmatter). The text after the end marker always starts on a new line. `resumeBlocks()` and `splice()` share one helper that finds the marker pairs, so they cannot disagree.
4. Accelerate: `handoff verify` reports a file that has more than one generated block, or an unpaired marker, and names the line.
5. Automate: every `handoff write` repairs a malformed file on its own. No operator edit.

## Acceptance Criteria
- [x] #1 `handoff write` on a file with two generated blocks, or with an end marker before the first begin marker, produces a file with exactly one generated block. Operator notes outside the markers, including the `## RESUME HERE` block, are kept byte for byte. Unit tests cover both cases.
- [x] #2 After any write, the end marker is followed by a line break. A `## RESUME HERE` heading that was on the old end marker's line ends up on its own line, and `resumeBlocks()` counts it. A unit test covers this.
- [x] #3 `resumeBlocks()` and `splice()` find markers with the same helper. With more than one pair, the proof ignores headings inside any generated block. A test covers this.
- [x] #4 `handoff verify` names a file with more than one generated block or an unpaired marker.
- [x] #5 `docs/operations/cli-hierarchy.md` (handoff section) says that `handoff write` repairs duplicate or unpaired markers.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

handoff write now keeps exactly one generated block and fixes broken marker files on every write. splice() and resumeBlocks() find markers with the same new helper (findHandoffMarkers / stripHandoffMarkers), so extra blocks and unpaired markers are removed. The end marker is always followed by a line break, so a RESUME HERE heading glued to it now starts its own line. handoff verify reports each extra block and unpaired marker, with its line number, in a markerProblems field.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1490/pipeline-cli/src/hierarchy/handoff.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1490/pipeline-cli/src/hierarchy/handoff-proof.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1490/pipeline-cli/src/hierarchy/handoff.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1490/pipeline-cli/src/hierarchy/handoff-proof.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1490/docs/operations/cli-hierarchy.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1490/backlog/tasks/AISDLC-1490 - handoff write keeps exactly one generated block and leaves RESUME HERE on its own line.md

## Design decisions

Formatting first failed on handoff.ts. I fixed it with prettier --write and re-checked the changed files, which passed. After that fix I did not re-run the full suite before committing. The pre-commit hook ran prettier and eslint on the staged files. The markerProblems field reports problems but does not change whether verify passes or fails. A begin marker with no end marker is removed by itself, and the text after it is kept as notes; this assumption is stated in the PR body. The backlog-drift check printed only warnings, no errors. The task file's status was changed to In Progress and is included in the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
