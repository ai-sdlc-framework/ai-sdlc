---
id: AISDLC-1491
title: 'cli-decisions import records historical decisions in one batch'
status: In Progress
assignee: []
created_date: '2026-12-01'
labels:
  - decision-catalog
  - pipeline-cli
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - .ai-sdlc/_decisions/events
priority: medium
---

## Description

**Five-step review (requirements first).**
1. Requirement: adopters keep decisions in places that predate the catalog (ADRs, dated tables, numbered rows in plans). The catalog is to be the one place for decisions, so those must come in as catalog records. The requirement holds. Source: arcana-website ARC-329 (operator ruling 2026-11-30: import every historical decision, mark superseded ones), which waits on this task.
2. Measured 2026-12-01 (pipeline-cli 0.48.0): there is no import command. `add` stamps the current time, needs one evidence ledger per decision and, with `--file --pr`, opens one PR per decision. arcana-website has 157 historical decisions (3 ADRs, 76 rows in `advisory/docs/decisions.md`, 75 D-numbers in `advisory/docs/PLAN.md`, 3 store entries), so one PR and ledger each is not workable. Hand-writing event files bypasses validation and the per-event file naming (AISDLC-719).
3. Delete: nothing. `add` keeps its evidence rule for new decisions; this command records decisions already made, so it carries no evidence ledger and asks no question.
4. Simplify: one command, `cli-decisions import <file.json>`, reading a JSON array where each item is `{date, by, summary, decision, rationale?, source: {file, ref}, supersedes?: <ref>}`. For each item it allocates the next DEC id and writes a `decision-opened` and an answered event with `ts` set to the original `date` (not now), a single option holding `decision`, the item's `by`, a `source` of `historical-import` and the `source.file`/`source.ref` (for example an ADR number or "D30") on the record, so the old number can still be found. When `supersedes` names another item's ref in the same batch, it also writes a `superseded` event for that record. With `--file --pr` it files the whole batch through cli-file as one branch and one PR. It prints a ref-to-DEC-id map (stdout JSON) for the adopter's MOVED.md. It refuses the whole batch, writing nothing, on any invalid item (missing date/by/summary/decision, bad date, an unknown `supersedes` ref, or a `source.ref` already imported).
5. Automate: re-running the same file is a no-op (match on `source.file` + `source.ref`), so a failed PR can be retried.

`operator-digest` should list imported records once under their own heading ("Imported historical decisions: N") rather than one line each.

Size: M.

## Acceptance Criteria

- [ ] #1 `cli-decisions import <file>` writes one opened + answered event pair per item, timestamped with the item's original date, with `source: historical-import` and the old file and ref on the record
- [ ] #2 A `supersedes` ref in the batch writes a `superseded` event for the record it names
- [ ] #3 An invalid item, an unknown `supersedes` ref or an already-imported ref refuses the whole batch and writes nothing
- [ ] #4 Re-running the same file writes nothing and prints the same ref-to-DEC-id map
- [ ] #5 `--file --pr` files the whole batch as one branch and one PR
- [ ] #6 `list` and `show` display imported records; `operator-digest` summarises them in one line
- [ ] #7 Tests cover each criterion above
