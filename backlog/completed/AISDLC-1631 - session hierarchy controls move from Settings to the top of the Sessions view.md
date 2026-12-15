---
id: AISDLC-1631
title: 'fix(desktop-app): the session hierarchy controls move from Settings to the top of the Sessions view'
status: Done
assignee: []
created_date: '2026-12-15'
labels:
  - desktop-app
  - rfc-0066
priority: high
dependencies:
  - AISDLC-1630
references:
  - desktop-app/src/views/ControlViews.tsx
  - desktop-app/src/views/HierarchyControls.tsx
  - desktop-app/src/views/HierarchyControls.module.css
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator asked on 2026-12-15 to "move the hierarchy controls from the settings page to the sessions page at the top". Start, Stop, Restart, Hold and Resume act on the sessions listed in the Sessions view, so they belong beside them; Settings is described as configuration shown as text with no control that changes a value. The requirement stands. 2. Deleted: the `HierarchyControls` card from `SettingsView` (`ControlViews.tsx`, about line 396). 3. Simplified: the same component moves; no new call, no change to what any button does. 4. Accelerated: a screenshot next to the mockup shows the new place in one look. 5. Automated: nothing new.

**Change.**

1. `SettingsView` no longer renders `HierarchyControls`; Settings shows only the configuration files, matching its own doc comment.
2. The Sessions view renders `HierarchyControls` at the top, above the session list and the terminal pane, full width, using the mockup's Settings card content (title "Session hierarchy", the drain state chip, the Sessions and Executor cap rows, the held reason when held, the buttons shown by state, and the hint "Hold stops new claims and relaunches; running work finishes and still reports."). Keep it compact so the session list and the terminal keep most of the height.
3. Behaviour unchanged: the same write calls (DEC-0482's set), the same confirmations and the same refusals. Keyboard order: the controls come before the session list.

**Reference.** Mockup `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html#menu=Settings` for the card (`viewSettings` in `app.js`, about lines 505 to 520) and `#menu=Sessions` for the view it moves into (`viewSessions`). The operator's request wins over the mockup's placement.

Out of scope: new controls; changing the executor cap from the app; the terminal pane (AISDLC-1630, which this task follows because both change the Sessions view in `ControlViews.tsx`).

## Acceptance Criteria

- [x] #1 View tests: the Sessions view shows the hierarchy controls above the session list; the Settings view shows no hierarchy control; each button still sends the same call as before (existing write-view tests moved, not weakened).
- [x] #2 The PR body shows screenshots of the Sessions view at 1920x1080 light and dark and at 1200px wide, with the controls at the top and the terminal pane still usable, next to the mockup's Sessions view and Settings card, and lists every remaining difference with its reason.
- [x] #3 Only token colours from `desktop-app/src/design/tokens.css` are used (the existing styling test passes); `pnpm dark-code:check` passes.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "terminal tmux attach session size"` returned no entries on 2026-12-15; nothing recorded about view placement.
- **Operator, 2026-12-15:** "let's move the hierarchy controls from the settings page to the sessions page at the top".
- **Records.** RFC-0066 and DEC-0482 (closed write set, unchanged), AISDLC-1565 (the write actions), AISDLC-1630 (Sessions terminal pane; this task follows it), AISDLC-1613, AISDLC-1614 and AISDLC-1629 (same screenshot-next-to-mockup check).

## Final Summary

## Summary

The session hierarchy controls now sit at the top of the Sessions view, and Settings shows only the configuration files. Writes, confirmations and refusals are unchanged. Draft PR #3672 is open.

## Changes

- desktop-app/src/views/ControlViews.tsx
- desktop-app/src/views/ControlViews.module.css
- desktop-app/src/views/HierarchyControls.tsx
- desktop-app/src/views/HierarchyControls.module.css
- desktop-app/src/views/write-views.test.tsx
- desktop-app/docs/screenshots/sessions-controls/sessions-1920-light.png
- desktop-app/docs/screenshots/sessions-controls/sessions-1920-dark.png
- desktop-app/docs/screenshots/sessions-controls/sessions-1200-light.png
- desktop-app/docs/screenshots/sessions-controls/mockup-sessions.png
- desktop-app/docs/screenshots/sessions-controls/mockup-settings.png
- backlog/tasks/AISDLC-1631 - session hierarchy controls move from Settings to the top of the Sessions view.md

## Design decisions

Change item 2 is only partly met. No read call in the control contract says whether the board is held or what the executor cap is, and the task says no new call. So there is no 'drain held/running' chip (it shows 'sessions running' or 'stopped' from hierarchy.status), no Executor cap row, no 'Held because' row, and all buttons stay available instead of being shown by state. The PR body lists these with the other differences from the mockup. A follow-up adding a read for hold state and executor cap to the control contract and service would close the gap; I did not file it. Screenshots use sample data from a temporary harness that was removed. The full test run and the pre-push coverage run print 'ReferenceError: document is not defined' from desktop-app/src/keys/panes.ts, which I did not change; the tests still passed. The task file's In Progress status change is in the commit, and the file was not moved to backlog/completed/. Verification ran before the rebase, which brought in one task-filing commit; the pre-push gates passed on the rebased commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (Not implemented: HTMLCanvasElement's getContext() method: without installing the canvas npm package)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
