---
id: AISDLC-1695.1
title: 'feat(desktop-app): a Runs view shows the history, conversation and logs of each task run'
status: To Do
assignee: []
created_date: '2026-12-23'
labels:
  - observability
  - desktop-app
  - rfc-0072
dependencies:
  - AISDLC-1695
  - AISDLC-1905
priority: medium
assumes: [RFC-0072, RFC-0066]
references:
  - spec/rfcs/RFC-0072-agent-run-history.md
  - desktop-app/src/menu.ts
  - desktop-app/src/views/index.tsx
  - desktop-app/src/views/SafeText.tsx
  - desktop-app/e2e/layout.e2e.test.ts
  - desktop-app/PRODUCT.md
  - docs/operations/why-a-run-failed.md
---

## Description

**Problem.** The app shows the board and the terminals, but not what an agent did in an earlier attempt or why it stopped.

**Changed scope.** RFC-0072 replaces the separate Logs screen of this task with one Runs view. The logs of a run become a tab of it.

**Mockup (approved by the operator on 2026-12-30, DEC-0788), from RFC-0072.**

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

**Confirmed with the mockup.**

- Only task claims are listed, not planner or dispatch sessions (OQ-4, DEC-0741).
- Text that looks like a secret is always hidden, and the app has no way to show it (OQ-2, DEC-0739).
- "Runs" after "Sessions" moves the number keys of Worktrees, Settings and Resources by one. The menu then has ten entries, and the tenth uses the key 0.
- "sent back" is not an outcome in the run record. It would be derived from a later attempt at the same task.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator asked to see what agents do, now and in the past. 2. Deleted: the separate Logs screen with its task, trace and component fields; `cli-logs` keeps them. 3. Simplified: one view, two tabs, three existing calls. 4. Accelerated: a run opens from the list, without looking up an id. 5. Automated last: live state follows in AISDLC-1906.

- A "Runs" entry in the project menu with the list, its three filters and the date from which runs are recorded.
- The Conversation tab shows messages and one line per tool call, per agent. The full input and output of a call open on request. Later pages load on request.
- The Logs tab shows what `cli-logs --trace` prints for the run, with the counts of records skipped and left out.
- Transcript text is shown as plain text, never as markup or links to follow. The view says that hiding secrets is best effort.
- A deleted transcript, a run without a session and a harness without transcripts each have their own message.
- The last line of the mockup, the last activity, is built in AISDLC-1906.

## Acceptance Criteria

- [x] #1 The operator has approved the mockup, and the approval is recorded in a decision record (DEC-0788).
- [ ] #2 The list and its filters show the same runs as `cli-runs list` (test).
- [ ] #3 The Conversation tab shows each agent's entries, opens one tool call in full and loads the next page (test).
- [ ] #4 The Logs tab shows the same records, in the same order, as `cli-logs --trace` for the run (test).
- [ ] #5 HTML and Markdown in a transcript are shown as text (test).
- [ ] #6 The three missing-transcript cases show their messages, and the run stays in the list (test).
- [ ] #7 The view is in the browser layout test, can be used by keyboard, and `PRODUCT.md` lists it.
- [ ] #8 The tenth menu entry opens with the key 0, and the keys of the first nine work (test).
- [ ] #9 The PR has screenshots of the view next to the mockup, in light and dark.
- [ ] #10 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0072, all five open questions answered by the planner on 2026-12-28 (DEC-0738 to DEC-0742); signed by the operator, signed off 2026-12-29 (#4437).
- **Provisional.** OQ-2 (DEC-0739) stays provisional until the security reviewer has checked the reader (AISDLC-1903). The operator approved this mockup on 2026-12-30 (DEC-0788).
- **Related.** AISDLC-1695 (`cli-logs`, done), DEC-0579 (approve the screen before it is built), AISDLC-1897 and AISDLC-1898 (open changes to panes and going back in the app).
- **Knowledge store.** `cli-context query "run history record transcript reader"` returned no entry on 2026-12-29.
