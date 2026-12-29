---
id: AISDLC-1774
title: 'feat(pipeline-cli): a proposed task is recorded with its date and listed until it is filed or dropped'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - hierarchy
priority: high
dependencies:
  - AISDLC-1773
references:
  - pipeline-cli/src/hierarchy/handoff.ts
  - pipeline-cli/src/hierarchy/handoff.test.ts
  - pipeline-cli/src/hierarchy/orient.ts
  - pipeline-cli/src/hierarchy/orient.test.ts
  - pipeline-cli/src/hierarchy/handoff-table.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - ai-sdlc-plugin/commands/planner.md
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** The planner proposes tasks in chat and in handoff prose, and many are never filed. The operator called this a gap on 2026-12-25. On that day about 20 proposals were waiting, some since 2026-11-22. `handoff note` records asks with a date, but it does not tell a proposed task from another ask, `orient` does not list them, and nothing reports their age.

On 2026-12-26 the operator added the missing half: "my not saying so doesn't mean I don't want them done". A list of open proposals is not enough when each one still waits for a reply. No answer means go ahead, within the classes of `docs/operations/decision-authority.md`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a proposal needs an outcome, not a new approval step. 2. Deleted: proposals kept only in prose. 3. Simplified: one more kind in the ledger that exists; no new store. 4. Accelerated: one short list at orientation. 5. Automated: the watchdog reports old ones.

- **Record.** `handoff note` gets the kind `task-proposed` with a short title. It is closed by the existing settled and dropped kinds; settled names the task id.
- **Orientation.** `orient --role planner` lists open ones, oldest first, with their age, within its size budget.
- **Watchdog.** One row reports proposals older than 3 days, at most once a day. The row tells the planner to file, timebox or drop the item now, not to ask again.
- **Name.** `orient` already uses the word proposals for proposed answers; the new section is called unfiled tasks.
- **Prompt.** `planner.md` says that every recommendation ends its turn in one of three states: class (a) is done or filed; class (b) is a decision with a timebox that takes the recommended option when it ends; class (c), and any post to other people, is a recorded ask that names what only the operator can do. No reply is never a reason to leave an item waiting. An explicit no or hold from the operator stands.

## Acceptance Criteria

- [ ] #1 A recorded proposal survives a handoff write and a clear (test).
- [ ] #2 `orient` lists open proposals with their age and leaves out settled and dropped ones (test).
- [ ] #3 The watchdog reports a proposal older than 3 days once a day, not every hour (test).
- [ ] #4 `orient` stays within its size budget with 50 open proposals and names the command that lists the rest (test).
- [ ] #5 `planner.md` and `docs/operations/cli-hierarchy.md` describe it.
- [ ] #6 `planner.md` states the three end states and that no reply means go ahead for classes (a) and (b); the watchdog row carries the same instruction (test on the row text).
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** AISDLC-1763 (orientation shows RFC questions without a record).
