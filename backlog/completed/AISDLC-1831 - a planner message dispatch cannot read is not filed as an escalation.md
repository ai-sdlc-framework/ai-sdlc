---
id: AISDLC-1831
title: 'fix(hierarchy): a planner message that dispatch cannot read is not filed as an escalation to the planner'
status: Done
assignee: []
created_date: '2026-12-27'
labels:
  - hierarchy
  - pipeline-cli
  - bug
priority: low
dependencies:
  - AISDLC-1827
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - ai-sdlc-plugin/mods/tests/hierarchy-dispatch.test.ts
  - pipeline-cli/src/hierarchy/escalation-file.ts
  - pipeline-cli/src/hierarchy/escalation-file.test.ts
---

## Description

**Problem.** When the planner sends the dispatch session a message that matches no accepted shape, the host writes an escalation file for the planner. The planner is then asked to answer its own message, and the watchdog repeats that until someone closes the file. No command closes it.

**Evidence.** `UNKNOWN-1798337301167.json` was written on 2026-12-27T02:08Z from a planner message about a wrong working directory. The directory was right again when checked on 2026-12-28, and the watchdog still reported the file 24 hours after it was written. `DEC-0713-1798421091941.json` has the same origin.

**Cause.**

1. The `default` branch of `handleMessage` in `dispatch.ts` calls `escalate` for every sender, and only then replies to a planner that the message was not acted on. That reply already tells the planner everything the file says.
2. `closeEscalationFiles` in `escalation-file.ts` keeps the newest file of each task id. All files without a task share the id `UNKNOWN`, so the newest one is never closed. AISDLC-1770 closes only files that name a closed decision or a completed task.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: an escalation exists to reach the planner; the sender of this message is the planner. 2. Deleted: the escalation file for a planner message. 3. Simplified: the reply that exists today is the only answer. 4. Accelerated: the planner learns of the refusal at once and gets no hourly repeat. 5. Automated: nothing new; the existing `close-escalation-files` command also closes the files already written.

- In the `default` branch, when `isPlannerSender` is true, send the "not acted on" reply and note it in the host state; do not call `escalate`. If the reply cannot be sent, write the file as today, so a message is never lost without a trace.
- Every other sender, `unknown` included, is handled as today.
- `close-escalation-files` also marks a file answered when its message starts with `unclassified message from <name>: ` and `<name>` is a planner entry of the roster, with that reason in the marker. This holds for the newest file too. `--dry-run` lists it.
- Do not change the accepted message shapes, and do not run any free text.

## Acceptance Criteria

- [x] #1 A test shows that an unclassified message from the planner gets the "not acted on" reply and writes no escalation file, both without a task id and with one in its text.
- [x] #2 A test shows that the file is written when the reply to the planner fails.
- [x] #3 A test shows that an unclassified message from an executor and from an unknown sender still writes the file.
- [x] #4 A test shows that `close-escalation-files` closes the newest `UNKNOWN` file when it came from the planner, keeps one that came from an executor, and writes nothing with `--dry-run`.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Watchdog report `1798424650391-udwa0i` to the planner, 2026-12-28.
- **Authority.** Class (a) fix, filed at once under DEC-0692 after a duplicate check of open and completed tasks.
- **Related.** AISDLC-1488 added the reply, AISDLC-1655 folds repeats that name a task, AISDLC-1711 added `close-escalation-files`, AISDLC-1770 closes files of closed decisions. AISDLC-1827 changes the same host file. Fork PR 3996 edits `handoff-readers.ts`; this task leaves that file alone.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 and returned no entry.
- **Control.** The planner is still told of every refused message, and a failed reply still leaves a file, so no control is weakened.

## Final Summary

## Summary

An unclassified planner message now gets only the "not acted on" reply, and an escalation file is written only when that reply is refused. `close-escalation-files` now also closes `UNKNOWN` files that came from the planner, even the newest one.

## Changes

- ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- ai-sdlc-plugin/mods/tests/hierarchy-dispatch.test.ts
- pipeline-cli/src/hierarchy/escalation-file.ts
- pipeline-cli/src/hierarchy/escalation-file.test.ts
- pipeline-cli/src/cli/hierarchy.ts
- docs/operations/cli-hierarchy.md

## Design decisions

cli-verify passed before the rebase onto the latest origin/main; it was not re-run after the rebase. The pre-push hook passed and the PR is a draft. A reply that is held behind an unreceipted message counts as delivered, so no file is written for it. I updated one existing AISDLC-1488 test that expected both a file and the reply. Two limits: a custom plannerName that is not in the roster is not recognised by close-escalation-files, and a file written because the reply failed is also closed by a later run of that command. The backlog task file in the worktree still has an uncommitted status change (To Do to In Progress) that I did not make and left alone.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (9938 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
