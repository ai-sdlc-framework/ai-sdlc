---
id: AISDLC-1815
title: 'feat(desktop-app): transcript retention is set in the app and its disk use is watched'
status: In Progress
assignee: []
created_date: '2026-12-27'
labels:
  - desktop-app
  - control-service
  - pipeline-cli
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/disk-report.ts
  - pipeline-cli/src/hierarchy/limits.ts
  - pipeline-cli/src/hierarchy/host-warnings.ts
  - pipeline-cli/src/hierarchy/write.ts
  - control-contract/src/calls.ts
  - control-service/src/writes.ts
  - desktop-app/src/views/LoadoutSection.tsx
---

## Description

**Problem.** The transcripts of agent sessions are the only full record of what an agent did. How long they are kept can be set only by hand in the Claude Code settings file, and nothing shows how much disk they use. The operator approved a longer period on 2026-12-27 on the condition that it is set in the app and that the size is watched, so it cannot grow without a bound.

**Cause.** Claude Code deletes old transcripts by its `cleanupPeriodDays` setting in `~/.claude/settings.json`, 30 days when absent. No part of the app or the control service reads or writes it, or measures `~/.claude/projects`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator asked for both parts, and the run history that comes next needs the transcripts. 2. Deleted: no second cleanup job and no second copy of the retention value. 3. Simplified: Claude Code keeps doing the deletion; the app edits its one setting. 4. Accelerated: nothing. 5. Automated: the size warning.

- In Settings, add a Transcripts section for this machine: days kept, size limit in GB, current size, oldest transcript, growth per day over the last 7 days, and the size expected when the full period is reached.
- Days kept is read from and written to `cleanupPeriodDays` in `~/.claude/settings.json`, so there is one value. The section says that it applies to every Claude Code project on this machine. Only a whole number from 7 to 365 is accepted. When the key is absent, show the default of 30 and say that it is the default.
- The write changes that key only, keeps every other key, replaces the file in one step, and refuses a file that is not valid JSON. It is one new closed call in the control contract, not a general settings write, and follows the path of `hierarchy.setLoadout`, including the rule that refuses executor sessions.
- A lower number makes Claude Code delete older transcripts. The app states how many files and GB would go and asks for a confirmation.
- The size limit is stored for this machine by the app, with a default of 60 GB. It never deletes anything.
- Add transcripts to the disk report and as a row in `resources.limits`. Raise a host warning at 80 percent of the limit, and also when the expected size at the full period is over the limit. Measure at most once an hour, away from the request path.

## Acceptance Criteria

- [ ] #1 The Transcripts section shows days kept, size, oldest transcript, growth per day, expected size and the limit (test).
- [ ] #2 Saving the days changes only `cleanupPeriodDays`; every other key keeps its value (test).
- [ ] #3 Zero, a negative number, a fraction, text and a number over 365 are refused by the service, and invalid JSON is left untouched (test).
- [ ] #4 A lower number needs a confirmation that names the files and GB affected (test).
- [ ] #5 An executor session cannot call the new write (test).
- [ ] #6 A warning appears at 80 percent of the limit and when the expected size is over the limit, and clears when neither holds (test).
- [ ] #7 The size is measured at most once an hour and no request waits for it (test).
- [ ] #8 Reaching the size limit deletes nothing (test).
- [ ] #9 The setting, the limit and the warning are documented in `docs/operations/`.
- [ ] #10 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator instruction in the planner session, 2026-12-27: the transcript setting belongs in the configuration of the application, its disk use must be monitored, and a longer period is approved.
- **Set by hand until this lands.** `cleanupPeriodDays` is 180 on the operator's machine since 2026-12-27.
- **Measured 2026-12-27.** 6.2 GB for about 30 days in `~/.claude/projects`; about 225 MB a day in the last 8 days, so about 40 GB at 180 days; 199 GB free.
- **Write set.** DEC-0482 left settings edits out of the first version. This instruction covers these two values only. A general settings editor is a separate decision.
- **Knowledge store.** `cli-context query` returned no entries for the desktop app topics on 2026-12-27.
- **Next.** The run history design reads these transcripts and decides how secrets in them are hidden.
