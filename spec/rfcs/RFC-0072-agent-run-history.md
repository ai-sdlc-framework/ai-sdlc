---
id: RFC-0072
title: Run history, one permanent record per agent run with a readable transcript
status: Approved
lifecycle: Signed Off
author: 'Dominique Legault'
created: 2026-12-28
updated: 2026-12-29
targetSpecVersion: v1alpha1
requires: []
assumes: [RFC-0050, RFC-0051, RFC-0059, RFC-0066, RFC-0071]
runtimeEvidence: []
requiresDocs:
  - operator-runbook
deferredDocs: true
deferredDocsDeadline: 2027-03-31
---

# RFC-0072: Run history, one permanent record per agent run with a readable transcript

**Status:** Signed Off, Engineering + Operator (v0.4, 2026-12-29). All five Open Questions answered by the planner (DEC-0738 to DEC-0742).
**Lifecycle:** Signed Off
**Author:** Dominique Legault
**Created:** 2026-12-28
**Updated:** 2026-12-29
**Target Spec Version:** v1alpha1

## Summary

From the operator direction of 2026-12-27: see what agents are doing, now and in the past,
and drill into each run the way one scrolls back in a terminal.

The conversations are already on disk, but nothing says which conversation belongs to which
attempt at which task. This RFC adds:

1. a permanent record per run that joins the task, the attempt, every session and every
   subagent, written by code and not by a model;
2. a reader that turns a run's transcripts into a redacted, readable timeline;
3. a Runs view in the desktop app: history, drill-down, live state, and later cost.

Everything stays on the operator's machine.

## Context

- Knowledge store: `cli-context query "run history transcript session retention redaction"`
  returned no entries (2026-12-28). None to cite.
- RFC-0066 OQ-4 (DEC-0492) put an interactive terminal in the app and left a transcript view
  "to a later version". This is that version.
- RFC-0071 gave each claim a trace id and added `cli-logs`, the timeline of log records. It
  deferred a Logs screen (OQ-7, DEC-0579) to AISDLC-1695.1, which waits for mockup approval.
- Transcript retention is already a setting: AISDLC-1815, approved by the operator on
  2026-12-27, set to 180 days on this machine.

## Current state (surveyed 2026-12-28, main@6511e2959)

| Fact | Measured or read in |
|---|---|
| No record joins a task, an attempt and its sessions | survey of `pipeline-cli`, `orchestrator`, hooks and board files |
| 0 of 767 finished verdicts carry a `sessionId`, although `cli-dispatch verdict --session-id` exists | `.ai-sdlc/dispatch/done/`, `pipeline-cli/src/cli/dispatch.ts` |
| 239 board session files name a transcript; 66 of those transcripts still exist | `.ai-sdlc/dispatch/sessions/` |
| That file is one per task, so a new round overwrites the last. A model writes it by following an instruction | `ai-sdlc-plugin/commands/executor.md`, `pipeline-cli/src/dispatch/sessions.ts` |
| 7,325 of 96,831 December usage rows (7.6 percent) name a task; the task is inferred from folder and branch | `~/.ai-sdlc/usage/ledger-2026-12.jsonl` |
| Every claim mints a new `traceId`. It is the only value that is unique per attempt | `pipeline-cli/src/dispatch/board.ts` |
| Round counters disagree or restart: `iteration`, `round`, `retryCount`, `iterationsAttempted` | `next-step.ts`, `review-rounds.ts`, `dispatch/types.ts` |
| `CLAUDE_CODE_SESSION_ID` is set in the shell of a Claude Code session | observed in one session, 2026-12-28 |
| The `SubagentStart` hook receives the parent session id, the agent id and the agent type | `ai-sdlc-plugin/hooks/subagent-start.js` |
| Transcripts are stored twice in this checkout: 6.5 GB in `~/.claude/projects` (all projects), 5.5 GB of copies in `.claude/transcripts`, which has no pruning | `du` on 2026-12-28; the copy hook was removed by AISDLC-1904 |
| `transcript-recall.ts` makes a text digest of a transcript, without secret redaction | `pipeline-cli/src/hierarchy/transcript-recall.ts` |
| `redactSecrets` (known secret shapes and key names) exists and is not applied to transcripts | `reference/src/security/secret-redact.ts` |
| The control service has no run or transcript-content call | `control-contract/src/calls.ts` |

## Goals

1. For any task, list every attempt with its start, end, outcome, sessions and subagents.
2. Open any attempt whose transcript still exists and read it from the first message to the last.
3. Keep the list of runs readable after the transcripts are deleted, and say that they are gone.
4. See what a running agent did last, and when, without attaching to its terminal.
5. Attribute tokens to a run by joining ids, not by guessing from folder and branch.

## Non-Goals

- Sending transcripts or run records off the machine, or showing them to other people. Team
  sharing is a separate product question.
- A second copy of any transcript.
- Replaying, resuming or editing a run.
- Changing `cli-logs` or the log shape of RFC-0071.
- Money per run. Tokens are recorded; a subscription has no price per call.

## Proposal

### Five-step review (requirements first)

1. **Question the requirement.** The need is "what did this agent do, and why did it stop".
   The conversation already answers that. What is missing is the way to find it.
2. **Delete.** Remove the model-run `record-agent` instruction, and the overlapping per-task
   session file once nothing reads it. The duplicate archive is OQ-3.
3. **Simplify.** One id for an attempt, the existing `traceId`. No new counter: the attempt
   number shown to a person is the position in the list. No database: append-only lines, like
   the usage ledger and the logs.
4. **Accelerate.** Ship the record first. Each day without it is a day of runs that can only be
   joined by inference.
5. **Automate last.** Stall explanations and comparisons come after people have used the history.

### What a run is

A **run** is one claim of one task, from the claim to its verdict, release or reap. Its id is
the claim's `traceId`. A task sent back for another round is claimed again and is a new run.
One run can span several sessions, because a clear or restart starts a new one, and each
session can start subagents. OQ-4 asks whether planner and dispatch sessions are runs too.

### The run record

Append-only JSON lines. Each line is one event; a reader folds the events of one `runId`.

```json
{"v":1,"ts":"...","event":"opened","runId":"<traceId>","project":"<repository id>","taskId":"AISDLC-1830","previousRunId":"<traceId>","worker":"ai-sdlc-executor-aisdlc-1830","branch":"..."}
{"v":1,"ts":"...","event":"session","runId":"...","sessionId":"...","harness":"claude-code","transcript":"<path>","reason":"claim"}
{"v":1,"ts":"...","event":"agent","runId":"...","sessionId":"<parent>","agentId":"...","agentType":"ai-sdlc:developer"}
{"v":1,"ts":"...","event":"closed","runId":"...","outcome":"success","prNumber":4313}
```

| Event | Written by | When |
|---|---|---|
| `opened` | the claim, in `board.ts` | the trace id is minted |
| `session` | the claim, from `CLAUDE_CODE_SESSION_ID`; the `SessionStart` hook after a clear or restart | the session is known |
| `agent` | the `SubagentStart` hook | a developer, reviewer or other subagent starts |
| `closed` | the verdict writer, the release and the reaper | the claim ends, with the reason |

Rules:

- **Code writes every line.** No prompt asks a model to record anything.
- **A failed write never fails the run.** It is logged through the RFC-0071 log.
- **No content.** The record holds ids, times, paths and outcomes; never prompt, reply or tool text.
- **Missing is shown as missing.** A run with no `closed` event shows as running only while its
  claim is inflight; otherwise it shows as "ended, reason not recorded".
- **Codex and API runners** write the same `session` event with their own `harness` value when
  they expose an id. A run without one says "no transcript for this harness".

### Reading a transcript

A reader in `pipeline-cli` takes a run id and returns pages of entries: time, speaker (person,
agent, tool), agent, a short text, and whether there is more. It extends the parser behind
`transcript-recall.ts`; it is not a third parser.

- **Paged.** It reads by byte offset and returns a bounded page, so a long transcript never
  loads whole.
- **Contained.** It opens only paths inside the harness's transcript folder, after resolving
  links, and only for a run that is in the record. A caller passes a run id, never a path.
- **Redacted.** All text passes `redactSecrets` before it leaves the reader. Redaction is best
  effort: it catches known shapes, not every secret. The view says so.
- **Data, not instructions.** Transcript text given to an agent is marked as data about the past,
  as the handoff digest already does.

Command: `cli-runs list [--task <id>] [--since 7d]`, `cli-runs show <run>`, and
`cli-runs transcript <run> [--agent <id>] [--json]`.

### Control service and app

The contract gains three read calls, a minor version (additive, RFC-0066 OQ-3): `runs.list`,
`runs.show` and `runs.transcript`. They use the same loopback, Host and token checks as every
other call. No write call is added. These routes go through the security reviewer.

One **Runs** view replaces the separate Logs screen of AISDLC-1695.1: a run's detail has a
Conversation tab and a Logs tab, and the Logs tab shows what `cli-logs --trace` prints.
AISDLC-1695.1 is rewritten to that scope when this RFC is signed off.

```
+------------+-----------------------------------------------------------------+
| Tasks      |  Runs   [ Task: all v ] [ Outcome: all v ] [ Since: 7 days v ]  |
| Sessions   |-----------------------------------------------------------------|
| > Runs     |  Task          Attempt  Started  Lasted  Outcome    Agents      |
| Worktrees  |  AISDLC-1830   2        09:02    running            3           |
|            |  AISDLC-1830   1        06:40    1 h 12  sent back  5           |
|            |-----------------------------------------------------------------|
|            |  AISDLC-1830, attempt 2      [ Conversation ] [ Logs ]          |
|            |  Executor > Developer > Correctness reviewer                    |
|            |  09:02  executor   Claimed the task                             |
|            |  09:04  developer  Read dispatch/board.ts                       |
|            |  09:31  developer  Ran the affected tests: 2 failed    [ more ] |
|            |  Last activity 40 seconds ago                                   |
+------------+-----------------------------------------------------------------+
```

The mockup is a sketch. As with DEC-0579, the operator approves the screen before it is built.

### Live state

For a running attempt the view shows the last entry and its age, from the end of the newest
transcript of that run. "Why is it stuck" starts with facts already known: waiting for a test
slot, waiting for a decision, a permission prompt, or no activity for some minutes. It makes no
model call.

### Tokens and comparison

Usage rows carry a session id and an agent id. Joined to the run record, they give tokens per run
and per agent type, for sessions that belong to one run. A session that worked on more than one
task is split by the time of each claim; in December that was 11 of the 346 sessions with a named
task. Comparison between attempts and tasks reads these totals.

## Implementation plan

| Phase | Work | Depends on |
|---|---|---|
| 1. Record | the event writer; claim, hooks, verdict, release and reaper; a test of the session id after a clear and after a resume; remove the model-run `record-agent` step; a check that compares finished verdicts with the record and counts runs with no session | none |
| 2. Reader and command | paged, contained, redacted reader, also for the tool-results folder; `cli-runs`, which hides loop-test claims unless asked and says from which date runs are recorded; `transcript recall` reads originals, then the second copy stops (OQ-3); runbook | Phase 1 |
| 3. Runs view | the three calls; list, Conversation and Logs tabs | Phase 2, approved mockup |
| 4. Live state | last activity and known waiting reasons | Phase 3 |
| 5. Tokens | the join to the usage ledger; totals and comparison | Phase 1 |

Phase 1 is done when, over one week of drains, at least 95 percent of finished runs have a session
whose transcript exists. That figure is a target, not a measurement; today's is close to zero.

## Security

- Transcripts are plain text and can hold secrets, client data and personal data. The app makes
  them easier to read, so redaction and path containment ship with the reader, not after it.
- The run record is private to the user (mode 0600), stays outside the repository, and is never
  committed. This repository is public.
- Any local process that can read the control-service token can call the new routes. Such a process
  can already read the transcripts directly, so this adds convenience, not new access.

## Open Questions

### OQ-1: Where the run record lives

Open: (a) per machine, `~/.ai-sdlc/runs/runs-YYYY-MM.jsonl` with a `project` field, like the logs
(DEC-0578) and the usage ledger; (b) per checkout, on the dispatch board; (c) committed to the
repository. Author's leaning: (a). It outlives a board reset and a deleted worktree, and joins to
usage without crossing folders. (c) would publish activity data in a public repository.

**Resolution (2026-12-28, planner; DEC-0738, ledger
`.ai-sdlc/decisions/evidence/DEC-0738.json`):** **Option (a) of the record.** The run record is
kept per machine in ~/.ai-sdlc/runs, one file per month, with a project field and a folder setting
like the usage ledger and the logs. It outlives a board reset and a deleted worktree. The
strongest case against it: no record is needed: a search of the transcripts already found the
claiming session of all 230 claims since 2026-12-23. It survives because that search read 3,515
files, depends on printed text and finds nothing once transcripts are deleted.

### OQ-2: How much of a transcript is shown

Open: (a) messages and one line per tool call, with a tool's full input and output on request; (b)
everything at once; (c) messages only. Also open: whether a person can turn redaction off for one
entry. Author's leaning: (a), with no way to turn redaction off; the raw file is still on disk for
whoever needs it.

**Resolution (2026-12-28, planner; DEC-0739, ledger
`.ai-sdlc/decisions/evidence/DEC-0739.json`):** **Option (a) of the record.** The reader shows
messages and one line per tool call; the full input and output of a call open on request. The
filter that hides secrets is always on. The strongest case against it: the filter also hides
harmless branch and folder names, and the app offers no way round it. It survives because the raw
file stays on disk for its owner, and a switch would put real secrets on the screen. Provisional:
until the security reviewer has checked the reader and the operator has approved the mockup.

### OQ-3: Retention, and the second copy

Open: how long the run record is kept, and whether the `SessionEnd` copy into `.claude/transcripts`
continues. Author's leaning: keep the record without a limit, since it is a few lines per run; let
the existing setting (AISDLC-1815) alone govern transcripts; and stop the copy, because the original
is now kept for 180 days. The handoff names files in the archive, so its readers move first.
Deleting the 5.5 GB already copied is the operator's call and is not part of this RFC.

**Resolution (2026-12-28, planner; DEC-0740, ledger
`.ai-sdlc/decisions/evidence/DEC-0740.json`):** **Option (a) of the record.** The run record is
kept without a limit, the existing 180-day setting alone governs transcripts, and the second copy
at the end of each session stops once the recall command can read the originals. The copies
already made are the operator's decision. The strongest case against it: the copy is the only
thing that outlives the setting: 1,018 archived sessions have no original left. It survives
because those losses come from the former 30-day limit; the operator has since chosen 180 days,
and that can be raised.

### OQ-4: Which sessions count as runs

Open: (a) task claims only; (b) also planner and dispatch sessions, as runs without a task; (c) every
session on the machine. Author's leaning: (a) first, with the record's `taskId` optional so that (b)
can follow without a new shape.

**Resolution (2026-12-28, planner; DEC-0741, ledger
`.ai-sdlc/decisions/evidence/DEC-0741.json`):** **Option (a) of the record.** Only task claims are
runs at first. A claim has a clear start, end and id; planner and dispatch sessions have none of
them. The strongest case against it: the operator asked about agents, not about tasks. It survives
because other sessions can be added later without rewriting old lines, although they then need
their own id, start and end and not only an optional task. The operator sees the scope in the
mockup before Phase 3.

### OQ-5: Runs from before the record

Open: (a) start empty; (b) rebuild past runs from the usage ledger and the board, marked "inferred".
Author's leaning: (a). With 7.6 percent of December usage rows naming a task, a rebuilt history would
be mostly gaps, and a wrong join misleads more than an empty list.

**Resolution (2026-12-28, planner; DEC-0742, ledger
`.ai-sdlc/decisions/evidence/DEC-0742.json`):** **Option (a) of the record.** The history starts
empty and says from which date runs are recorded. An import would be used once, and the record
collects as many runs in about a week. The strongest case against it: claims since 2026-12-23 can
be joined to their session exactly, so the RFC's reason for starting empty does not hold for them.
It survives on cost, and the import stays possible until about 21 June 2027, while the transcripts
exist.

## Alternatives considered

- **A model writes the session id at the verdict.** The option exists and was used in 0 of 767
  verdicts.
- **Search all transcripts when asked.** Needs no record, but reads gigabytes per question and still
  has to guess the attempt.
- **Store the conversation in a database.** A second copy of sensitive text to protect and prune.
- **Read the terminal's scrollback.** It ends with the session, and RFC-0066 keeps terminal output
  out of events because a pane can show secrets.

## What would prove this wrong

- `CLAUDE_CODE_SESSION_ID` is missing or stale after a clear, so claims record the wrong session.
  Phase 1 tests this first, against a real clear; the `SessionStart` hook is the fallback.
- People open the Logs tab and not the Conversation tab: the transcript reader was not the need.

## References

RFC-0050, RFC-0051, RFC-0059, RFC-0066 (OQ-3, OQ-4), RFC-0071 (OQ-6, OQ-7), DEC-0492, DEC-0578,
DEC-0579, AISDLC-1694, AISDLC-1695, AISDLC-1695.1, AISDLC-1815.

## Sign-Off

- [x] Engineering (Dominique Legault), 2026-12-29 (on the operator's instruction of 2026-12-28, repeated on 2026-12-29; answers marked provisional stay provisional)
- [x] Operator (Dominique Legault), 2026-12-29 (on the operator's instruction of 2026-12-28, repeated on 2026-12-29; answers marked provisional stay provisional)

## Revision History

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-12-28 | First draft, from the operator direction of 2026-12-27. |
| 0.2 | 2026-12-28 | Open Questions answered by the planner; plan and tables follow the answers. |
| 0.3 | 2026-12-29 | Draft to Ready for Review. |
| 0.4 | 2026-12-29 | Signed off by Engineering and Operator. The runbook is deferred to 2027-03-31. |
