---
id: AISDLC-1632
title: 'fix(desktop-app): Decisions list rows stack state, id and research on the left, and the list and detail split is draggable'
status: Done
assignee: []
created_date: '2026-12-15'
labels:
  - desktop-app
  - rfc-0066
priority: high
dependencies: []
references:
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/views/DecisionsView.module.css
  - desktop-app/src/views/AnswerForm.tsx
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator asked on 2026-12-15, with a screenshot of the Decisions view, to stack "the status, id and other status fields on top of each other at the start, then the rest for the description so we have more space for the description which is multiple lines", to make "the vertical bar that is between them" draggable "so users can dynamically adjust how much space they want", and that "the text area we have for the decision description should be the full width". In the screenshot each row is one line of four parts: the state chip, the id, the summary wrapped in a narrow middle column, and the research chip ("no ledger", "ledger failed") at the far right. The summary gets about a third of the row and a long one runs to twelve lines. The requirement stands. 2. Deleted: the far-right research chip position and the fixed list width (`.split` in `DecisionsView.module.css` fixes the list column between 1.5 and 2.25 sidebar widths). 3. Simplified: one left column per row; one splitter. 4. Accelerated: a screenshot next to the operator's screenshot shows the gain in one look. 5. Automated: nothing new.

**Change.**

1. **Row layout.** `DecisionRow` puts a narrow left column with, stacked top to bottom: the state chip (`StateBadge`), the id (mono), the research state (`ResearchState`, open decisions only) and the age (`RowMeta`). The summary takes all of the remaining width, top-aligned, wrapping on as many lines as it needs. The left column has one fixed width for every row so the summaries line up. The row's accessible name stays `<id> <summary>`; `j`/`k` and Enter behave as today.
2. **Draggable split.** The border between the Decision list and the Decision detail becomes a splitter the operator drags to set the list width. It has `role="separator"`, `aria-orientation="vertical"`, `aria-valuenow`/`min`/`max`, a visible hover and focus state, Left and Right arrow keys move it, and a double click restores the default. The width is clamped so neither pane goes below a usable minimum, and it is remembered across restarts on this machine (local UI state, no service call and no write call). If another view already has a splitter, reuse it; otherwise build one small component the other split views can adopt later (do not convert them in this task).
3. **Full-width text.** In the detail pane the decision's description (the body shown by `SafeText`) and the answer's rationale text area in `AnswerForm` span the full width of the pane, with no fixed or maximum width of their own.

**Reference.** The operator's screenshot (2026-12-15, Decisions view, Open group of 16). The approved mockup `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html#menu=Decisions` (`viewDecisions` in `app.js`) for everything else; this task's row layout and splitter replace the mockup's where they differ.

Out of scope: buttons that start research on a decision ("Run research again", "Talk it through"): they need the planned "decisions arrive researched" RFC (not yet drafted) and a decision record that widens the closed write set of DEC-0482. Other views' splits.

## Acceptance Criteria

- [x] #1 View tests: a decision row renders the state, id, research state and age inside one left column before the summary; the row's accessible name is unchanged; `j`/`k` and Enter still move and open.
- [x] #2 Splitter tests: the separator has its ARIA role and values; arrow keys change the list width within the clamp; double click restores the default; the width persists across a remount.
- [x] #3 The decision body and the rationale text area fill the detail pane's width (test on the computed style or class, not a pixel count).
- [ ] #4 The PR body shows screenshots of the Decisions view at 1920x1080 light and dark and at 1200px wide, one with the splitter dragged wide and one narrow, placed next to the operator's 2026-12-15 screenshot, and lists every remaining difference with its reason.
- [x] #5 Only token colours and sizes from `desktop-app/src/design/tokens.css` are used (the existing styling test passes); `pnpm dark-code:check` passes.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "desktop decisions view layout"` returned no entries on 2026-12-15.
- **Operator, 2026-12-15:** the request quoted in the Five-step review, with the screenshot of the Decisions view.
- **Records.** RFC-0066 and DEC-0482 (closed write set, unchanged: the splitter is local UI state), AISDLC-1613 (Decisions view matches the mockup), AISDLC-1631 (Sessions view; no shared file with this task).

## Final Summary

## Summary

Decision rows now stack state, id, research state and age in one left column, with the summary taking the rest of the row. The list/detail border is a draggable, keyboard-operable splitter that remembers its width, and the decision body and rationale field fill the detail pane. Draft PR opened.

## Changes

- desktop-app/src/views/DecisionsView.tsx
- desktop-app/src/views/DecisionsView.module.css
- desktop-app/src/views/SafeText.tsx
- desktop-app/src/views/SafeText.module.css
- desktop-app/src/views/AnswerForm.tsx
- desktop-app/src/views/AnswerForm.module.css
- desktop-app/src/design/components/Splitter.tsx
- desktop-app/src/design/components/Splitter.module.css
- desktop-app/src/design/index.ts
- desktop-app/src/design/tokens.css
- desktop-app/src/views/decisions-split.test.tsx
- desktop-app/docs/screenshots/decisions/

## Design decisions

AC4 is only partly met. The PR has 1920x1080 light and dark, 1200px, wide-splitter and narrow-splitter screenshots, a before image rendered from main, and the list of differences. The operator's own 2026-12-15 screenshot is not embedded, because it is a personal desktop capture and the repository is public; the operator can attach it in a PR comment. The screenshots are headless Chrome renders with sample data, not the Tauri app. The rationale control is still a single-line input; only its width changed. The detail pane minimum is 28rem because 20rem squeezed the research table at 1200px. The full verification run and dark-code:check ran before the rebase onto origin/main, which added one backlog-filing commit; the pre-push hook passed after it. The task file in the worktree has an uncommitted status change (To Do to In Progress) that I did not make and left out of the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (Not implemented: HTMLCanvasElement's getContext() method: without installing the canvas npm package)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
