---
id: AISDLC-1575
title: 'Planner rotation writes one handoff file, carries the latest reply and never rotates a fresh session'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - hierarchy
  - plugin-hooks
dependencies: []
references:
  - pipeline-cli/src/hierarchy/handoff.ts
  - pipeline-cli/src/hierarchy/handoff-proof.ts
  - ai-sdlc-plugin/hooks/hierarchy/planner.ts
  - ai-sdlc-plugin/hooks/hierarchy/executor.ts
  - docs/operations/cli-hierarchy.md
priority: high
---

## Description

Operator request 2026-12-13: file a fix task for the three faults seen in the planner rotation of 2026-12-13 between 01:35Z and 01:39Z. Together they lost the operator's eight RFC-0066 answers from the handoff, showed the operator a 36-minute-old reply, and cleared a session that had just started.

**Fault 1: the notes went into the previous day's file.** `pipeline-cli/src/hierarchy/handoff.ts:391` names the handoff file by UTC date (`now.toISOString().slice(0,10)`). Planner session `d00b4afa` had been editing `project_planner_handoff_2026_12_12.md`. At 01:37:17Z, after UTC midnight, it rewrote the `## RESUME HERE` block there and replied with that path. The module's `handoff write` at 01:37:17.690Z (`.ai-sdlc/dispatch/log/rotations.jsonl`, tokens 197472) wrote `project_planner_handoff_2026_12_13.md`. The next session read the `_12_13` file, which held none of the answers. Nothing ties the file the session edits to the file `handoff write` produced, and the proof (`handoff-proof.ts`) did not catch the difference.

**Fault 2: the reply carried across the clear was 36 minutes old.** Session `e953f4bb` started at 01:37:19.692Z with `last-reply: OQ-1 noted: A, Electron...`, a line from 00:59Z. One turn of `d00b4afa` ran from about 00:36Z to 01:35:41.704Z and held the whole OQ-1 to OQ-8 walk. The reply is captured only at turn end (`ai-sdlc-plugin/hooks/hierarchy/planner.ts:240-246`, read by `readTranscriptReply` and `TRANSCRIPT_REPLY_SCRIPT`, `planner.ts:67-84`), is skipped while `handoffTurnPending` is set, and a failed read keeps the old reply (`restoreLastReply`, `planner.ts:124-128`). It is passed on by `executor.ts:975-980` and `resumeAfterClear` (`executor.ts:1020-1030`). The handoff prompt was also submitted three times within 600 ms (01:35:41.722Z, 01:35:41.993Z, 01:35:42.255Z), which suggests `beginRotation` (`executor.ts:782-813`) ran more than once. The root cause of the stale reply is NOT established.

**Fault 3: a fresh session was rotated after 61 seconds.** `e953f4bb` ended its first turn at 01:38:22.078Z and received the handoff prompt at 01:38:22.089Z. `rotations.jsonl` records the rotation at 01:39:06.607Z with tokens 65421, under the threshold `PLANNER_ROTATE_AT_TOKENS = 150_000` (`planner.ts:27`). Candidates: a token measure taken before the clear and acted on after it (`planner.ts:259-290`), a `pendingRotate` left set (`planner.ts:253-254`), or one of the duplicate rotations of fault 2. The cause is NOT established.

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** The requirement (AISDLC-1036, AISDLC-1466) is that a planner clear loses nothing the next session needs and that the operator sees the last thing the planner said. A date in the file name is not part of that requirement. It exists only to keep old handoffs readable.
2. **Deleted.** The second and third submissions of the handoff prompt for one rotation, and every rotation state that survives a clear (pending flag, token measure). If the date in the file name cannot be made safe, delete the date-based lookup in favour of one path recorded per rotation.
3. **Simplified.** One rotation has one handoff path. `handoff write` decides it, the handoff prompt names it, and the proof checks the `## RESUME HERE` block in that file only. A session never has to work out the path.
4. **Accelerated.** A rotation submits one prompt instead of three.
5. **Automated.** `handoff read` warns when a handoff file of another date holds a newer `## RESUME HERE` block than the one it prints.

**Required behaviour.**

- **One file per rotation.** The handoff prompt names the absolute path `handoff write` will use. The proof refuses (and says why) when the session's reply names another file or when the `## RESUME HERE` block changed in a different handoff file after the request. Midnight UTC between the routine and the write does not change the path.
- **Newest block wins on read.** `handoff read --role planner` prints a `## STALE HANDOFF` style warning naming the other file when a planner handoff file of another date has a `## RESUME HERE` block newer than the one in the file it reads.
- **Latest reply.** Reproduce fault 2 first (a turn longer than 30 minutes with several assistant replies, then a rotation). The `last-reply:` text is the last assistant text of the session before the handoff turn, read at rotation time if the turn-end capture is older. When no reply can be read, `last-reply:` is omitted, never an older one.
- **One prompt per rotation.** A rotation in progress is not started again. Three trigger events in one second submit one handoff prompt.
- **No rotation of a fresh session.** A clear resets the pending-rotate flag and the token measure. A rotation is started only from a measure taken in the current session, at or above the threshold.

## Acceptance Criteria

- [x] #1 Before coding, the causes of fault 2 and fault 3 are established from the hook's own log and a reproduction, and named in the PR body. If one cannot be reproduced, the PR says so and adds the log line that would show it next time.
- [x] #2 A test sets the clock to 23:59:50Z, runs the handoff routine across midnight and shows the prompt, the session's edit and `handoff write` all use the same path.
- [x] #3 A test shows the proof refusing when the `## RESUME HERE` block was rewritten in another handoff file than the one `handoff write` produced, with a message naming both paths.
- [x] #4 A test shows `handoff read` warning when another date's planner handoff file holds a newer `## RESUME HERE` block.
- [x] #5 A test with a long turn holding several assistant replies shows `last-reply:` carrying the last one; a test with an unreadable transcript shows `last-reply:` omitted.
- [x] #6 A test fires the rotation trigger three times within one second and counts one submitted handoff prompt.
- [x] #7 A test clears a session whose last measure was above the threshold, ends one turn at 65k tokens in the new session, and shows no handoff prompt.
- [x] #8 `docs/operations/cli-hierarchy.md` ("Rotation and the handoff routine") states the one-path rule and that rotation state does not survive a clear.

## Context

- **Knowledge store.** `cli-context query "handoff rotation"` and `cli-context query "planner context rotation handoff routine resume block"` returned no entries on 2026-12-13.
- **Related records.** AISDLC-1036, AISDLC-1048, AISDLC-1100, AISDLC-1159 and AISDLC-1466 (earlier rotation and handoff work, all completed). No open task or PR covers these faults.
- **Evidence.** Planner transcripts `d00b4afa` and `e953f4bb` (2026-12-13), `.ai-sdlc/dispatch/log/rotations.jsonl` entries at 01:37:17.690Z and 01:39:06.607Z, and the planner's report to the operator at 01:42:44Z in transcript `663f8a0c-bb9c-42fd-b6cc-4a5f5258ec97`.

## Final Summary

## Summary

A planner rotation now decides one handoff path (`handoff mark`), names it in the prompt and pins `handoff write --pin` to it. The carried reply is re-read at rotation time and omitted if unreadable. A rotation that is already starting ignores further triggers, and a clear resets rotation state. The proof refuses a stray handoff file, and `handoff read` warns when another day's file holds a newer RESUME HERE block. The docs are updated.

## Changes

- ai-sdlc-plugin/hooks/hierarchy/executor.ts
- ai-sdlc-plugin/hooks/hierarchy/planner.ts
- ai-sdlc-plugin/mods/tests/hierarchy.test.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/cli/hierarchy.test.ts
- pipeline-cli/src/hierarchy/handoff.ts
- pipeline-cli/src/hierarchy/handoff-proof.ts
- pipeline-cli/src/hierarchy/rotate-request.ts
- pipeline-cli/src/hierarchy/index.ts
- pipeline-cli/src/hierarchy/handoff-rotation-path.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

AC-1 is only partly established. The midnight path fault and the duplicate prompts are reproduced by tests. The duplicate-prompt tests fail when the new guard is removed. The 61-second rotation is most likely a late duplicate rotation that set `handoffTurnPending` after the clear. That is inferred and not proven against the live log. The stale reply is suspected to come from the 1 MB transcript read window plus `restoreLastReply` keeping the old stored line. That is also not proven. The PR body says so and lists the new log lines that would show each cause next time. `HOOKS_MODULE_BUILD` is bumped to 4. The backlog claim edit (status In Progress) is folded into the single commit, because commitlint rejects the `backlog` scope.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
