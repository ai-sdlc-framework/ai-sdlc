---
id: AISDLC-1490
title: "handoff write keeps exactly one generated block and leaves RESUME HERE on its own line"
status: In Progress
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
- [ ] #1 `handoff write` on a file with two generated blocks, or with an end marker before the first begin marker, produces a file with exactly one generated block. Operator notes outside the markers, including the `## RESUME HERE` block, are kept byte for byte. Unit tests cover both cases.
- [ ] #2 After any write, the end marker is followed by a line break. A `## RESUME HERE` heading that was on the old end marker's line ends up on its own line, and `resumeBlocks()` counts it. A unit test covers this.
- [ ] #3 `resumeBlocks()` and `splice()` find markers with the same helper. With more than one pair, the proof ignores headings inside any generated block. A test covers this.
- [ ] #4 `handoff verify` names a file with more than one generated block or an unpaired marker.
- [ ] #5 `docs/operations/cli-hierarchy.md` (handoff section) says that `handoff write` repairs duplicate or unpaired markers.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
