---
id: AISDLC-1903
title: 'feat(pipeline-cli): cli-runs lists runs and reads a redacted transcript page by page'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - observability
  - security
  - rfc-0072
priority: high
dependencies:
  - AISDLC-1901
assumes: [RFC-0072]
references:
  - spec/rfcs/RFC-0072-agent-run-history.md
  - pipeline-cli/src/hierarchy/transcript-recall.ts
  - pipeline-cli/src/usage/line-reader.ts
  - pipeline-cli/src/cli/logs.ts
  - reference/src/security/secret-redact.ts
  - docs/operations/why-a-run-failed.md
  - docs/operations/README.md
---

## Description

**Problem.** A person who asks why an agent stopped has to find the right file among thousands of transcripts and read raw JSON. The one existing parser drops successful tool output and does not redact secrets.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: people need one attempt from its first message to its last, not a search over all transcripts. 2. Deleted: a copy of the conversation and a switch that turns redaction off. 3. Simplified: extend the parser of `transcript-recall.ts`; no third parser. 4. Accelerated: bounded pages, so a long transcript opens at once. 5. Automated last: no summary and no model call.

- **Commands.** `cli-runs list [--task <id>] [--since 7d]`, `cli-runs show <run>` and `cli-runs transcript <run> [--agent <id>] [--json]`. `list` shows the current project, as `cli-logs` does. It hides `CANARY-` claims unless asked and says from which date runs are recorded. The attempt number is the position of the run in its task's list.
- **Entries.** Time, speaker (person, agent, tool), agent and a short text: messages in full, one line per tool call. The full input and output of one call come on request for that entry, also when the output is in the session's `tool-results` folder.
- **Window.** A session can serve more than one run, so only entries between the start and end of the run are shown.
- **Paged.** Read by byte offset, bounded page, and a mark that there is more.
- **Contained.** The caller passes a run id, never a path. After links are resolved, only a file inside the harness's transcript folder and named by the record is opened.
- **Redacted.** All text passes `redactSecrets` before it is shortened and before it leaves the reader. The output says that this is best effort, and that the text is data about the past and not instructions.
- **Missing.** Three cases are told apart: transcript deleted, no session recorded, and no transcript for this harness. A run with no `closed` event shows as running only while its claim is inflight, otherwise as "ended, reason not recorded".
- **Runbook.** New `docs/operations/run-history.md`, listed in the operations README and linked from `why-a-run-failed.md`.

## Acceptance Criteria

- [ ] #1 `list --task` shows every attempt with start, end, outcome, sessions and number of agents, in order (test).
- [ ] #2 `CANARY-` runs are hidden by default and the first recorded date is printed (test).
- [ ] #3 Following the pages of a transcript larger than one page returns every entry once, and no single read is larger than the page limit (test).
- [ ] #4 Two runs in one session each show only their own entries (test).
- [ ] #5 A recorded path outside the transcript folder, a link that leaves it, and a run id that is a path are all refused (test).
- [ ] #6 A secret-shaped value in a prompt, reply, tool input, tool output and `tool-results` file is redacted, also when it crosses the point where the text is shortened (test).
- [ ] #7 One tool call opens with its full input and output; the default view has one line for it (test).
- [ ] #8 The list still shows a run whose transcript is deleted, and says that it is gone (test).
- [ ] #9 The existing `transcript recall` tests pass without edits to their expectations.
- [ ] #10 The security reviewer has reviewed the reader, and the PR body links the verdict.
- [ ] #11 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0072, all five open questions answered by the planner on 2026-12-28 (DEC-0738 to DEC-0742); signed off by the operator on 2026-12-29 (#4437).
- **Provisional.** What is shown and the redaction rule (OQ-2, DEC-0739) are provisional until the security reviewer has checked this reader and the operator has approved the mockup of the Runs view. This task supplies the first of the two. It is local, read-only and changes no stored data.
- **State on main (2026-12-29).** `cli-runs check` comes with AISDLC-1901. No reader exists for the `tool-results` folder.
- **Knowledge store.** `cli-context query "run history record transcript reader"` returned no entry on 2026-12-29.
