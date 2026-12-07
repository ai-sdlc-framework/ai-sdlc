---
id: AISDLC-1535
title: "handoff read prints one entry per ask key, summarizes old asks, and leaves outward actions and the transcript out by default"
status: To Do
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - context-budget
dependencies: []
references:
  - pipeline-cli/src/hierarchy/handoff.ts
  - pipeline-cli/src/hierarchy/handoff.test.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

A cleared planner session runs `cli-hierarchy handoff read --role planner` first. Its output is too large for that job: 17.6 KB in arcana-website (plugin 0.50.0) and 28.8 KB in this repo (2026-12-07). Most of it is history the planner does not need to resume.

- `pendingAsks()` (`handoff.ts:200-208`) keeps every `asked` entry without a later `settled` for its ref, forever and without dedup. arcana-website had 18, the oldest from 2026-11-22, one key listed twice.
- `## Outward actions` (`handoff.ts:327-332`) prints the 20 newest ledger entries every time.
- `## Transcript` (`handoff.ts:333`) repeats the digest of the turns just before the clear, including the clear and restart prompt themselves.
- `--full` today only widens the prose tail (`boundedHandoffView`, `handoff.ts:639-659`); the generated block is always printed whole.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: the handoff must let a cleared session resume with every open ask, outward action and recent turn in view (AISDLC-1163, AISDLC-1049, AISDLC-1132). Resuming needs the open asks; the full outward-action history and the transcript are only needed when something is unclear, and the stale-handoff path already names `transcript recall`. 2. Deleted: duplicate ask lines for one key; outward actions and transcript from the default `read`. 3. Simplified: one line per open ask key (the newest `asked`); asks older than 7 days collapse to one count line naming `handoff read --full`. 4. Accelerated: a planner reaches work with a smaller first read. 5. Automated: a byte-budget test pins the default output.

- `handoff read` (default) prints, per open ask key, only the newest `asked` entry; asks older than 7 days print as `N older asks (handoff read --full lists them)`.
- `## Outward actions` and `## Transcript` print only with `--full`. The `## STALE HANDOFF` section and its recall command still print by default.
- `handoff note --kind dropped --ref <key> [--summary <why>]` closes an open ask without claiming it was answered; `pendingAsks()` treats `dropped` like `settled`.
- The written handoff file is unchanged; only the `read` view is trimmed. The SessionStart reload (`hierarchy-role.js` `readHandoffText`) gets the trimmed view.

## Context

No knowledge entries matched (`cli-context query "handoff read output size planner context budget"`). Source: upstream report from the arcana-website planner, 2026-12-07 (cleared planner measured at 19% of context before any work, target 15%); sizes re-measured in this repo the same day. Related, all Done: AISDLC-1163 (pending asks), AISDLC-889 (bounded view and `--full`), AISDLC-1049 (outward-action ledger), AISDLC-1132 (transcript section).

## Acceptance Criteria
- [ ] #1 Two `asked` entries with the same ref and no `settled` print as one line, the newest (test).
- [ ] #2 Open asks older than 7 days print as one count line naming `--full`; `--full` lists them all (test).
- [ ] #3 `handoff note --kind dropped --ref <key>` is accepted, requires `--ref`, and removes the key from Pending asks (test); the usage text and docs list the kind.
- [ ] #4 Default `read` omits `## Outward actions` and `## Transcript`; `--full` includes both; `## STALE HANDOFF` still prints by default (tests).
- [ ] #5 A test builds a ledger with 50 asks over 30 days (10 duplicate keys), 40 outward actions and a transcript digest, and fails when the default `read` generated block exceeds 4,000 bytes.
- [ ] #6 `docs/operations/cli-hierarchy.md` describes the default view, `--full` and `dropped`.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
