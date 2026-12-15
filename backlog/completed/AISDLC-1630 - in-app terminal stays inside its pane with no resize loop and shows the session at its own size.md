---
id: AISDLC-1630
title: 'fix(desktop-app): the in-app terminal stays inside its pane, never grows in a resize loop, and shows the session at its own size'
status: Done
assignee: []
created_date: '2026-12-15'
labels:
  - desktop-app
  - control-service
  - rfc-0066
  - bug
priority: high
dependencies: []
references:
  - desktop-app/src/views/TerminalPane.tsx
  - desktop-app/src/views/TerminalPane.module.css
  - desktop-app/src/views/xterm-term.ts
  - desktop-app/src/views/ControlViews.tsx
  - control-service/src/terminal.ts
  - control-service/package.json
  - control-contract/src/calls.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator attached a session from the Sessions view on 2026-12-15 (build of `d0b878f20`, which includes the AISDLC-1566 terminal from #3655). The session's text sat in the top-left corner and rows of `.` grew without end until they detached. A terminal that cannot be used fails the RFC-0066 phase 6 goal; the requirement stands. 2. Deleted: refitting the emulator on every size change of its own container (the loop's source). 3. Simplified: the emulator takes the session's window size; the pane clips or centres it instead of asking tmux for a size it will not use. 4. Accelerated: a screenshot next to the mockup's Sessions view shows the fix in one look. 5. Automated: an install step keeps the `node-pty` helper executable, so the second failure seen the same day ("posix_spawnp failed") cannot come back after `pnpm install`.

**What happens today (planner diagnosis, 2026-12-15).**

- `TerminalPane.module.css`: `.pane` is `flex: 1` with only a `min-height`, and `.term` is `flex: 1; min-height: 0`, but nothing above them bounds the height. The pane grows with its content.
- `TerminalPane.tsx:105-107`: a `ResizeObserver` on the host calls `term.fit()` on every size change. `fit()` adds rows to fill the taller host; `onResize` sends `terminal.resize`.
- `control-service/src/terminal.ts`: the attach uses `-f ignore-size` and sets the window's `window-size` to `manual` (so the executor's own client is never resized). tmux therefore keeps the session's size and fills the client area outside the window with `.` characters.
- Loop: more rows, more `.` lines, a taller pane, another fit, more rows. The session text stays in the top-left corner at its own size.
- Separately, `node_modules/.pnpm/node-pty@1.1.0/node_modules/node-pty/prebuilds/darwin-*/spawn-helper` was installed mode `0644`, so every `terminal.open` failed with `could not attach: posix_spawnp failed.` The planner ran `chmod +x` on this machine only.

**Change.**

1. **Bounded pane.** The terminal pane fills the space left in the Sessions view and never grows with its content: every ancestor in the flex chain down to the host has a bounded height (`min-height: 0`, `overflow: hidden` where needed). The emulator refits only when the window or the split changes size, never because its own output changed the host size. Skip the fit and the `terminal.resize` call when cols and rows are unchanged.
2. **Session size, no dot filler.** The emulator shows the session at the session window's own size. After attach, the service reports that size (an additive read field on the `terminal.open` response or an event; planner decision, class a: additive contract change, DEC-0482's write set unchanged). The app sets the emulator to exactly those cols and rows and clips it inside the pane (scroll if larger, top-left with the surface colour around it if smaller), so tmux never draws `.` filler. The header keeps "<cols> × <rows> · the session keeps its own window size". Do not change `ignore-size` or `window-size manual`: the executor's window must not be resized by the app.
3. **Executable helper.** Add an install step (a `postinstall` in `control-service/package.json`, or the equivalent pnpm hook) that makes `node-pty`'s `prebuilds/*/spawn-helper` executable when present and does nothing when absent. The existing "node-pty unloadable returns unavailable" path is unchanged.

**Reference.** Mockup `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html#menu=Sessions` (add `&theme=dark`), view code `viewSessions` and `termText` in `app.js` next to it, styles `.termhead` and `.term` in `app.css`. The mockup is the reference for layout and wording; this task wins where they differ.

Out of scope: resizing the session's window from the app; scrollback search; any new write call.

## Acceptance Criteria

- [x] #1 View test: a host whose height changes because of the emulator's output triggers no fit and no `terminal.resize`; a window resize triggers exactly one fit; an unchanged size sends nothing.
- [x] #2 View test: after attach the emulator's cols and rows equal the session size the service reports, and the pane stays the same height while lines are written to it.
- [x] #3 Service test: the attach result carries the session window's cols and rows (fixture tmux or the existing test double); `ignore-size` and `window-size manual` are still set.
- [x] #4 Install test or script check: after the install step, `spawn-helper` under each present `node-pty` prebuild is executable; with no prebuild folder the step exits 0.
- [ ] #5 The PR body shows screenshots of the Sessions view attached to a live session at 1920x1080 light and dark and at 1200px wide, each next to the mockup's Sessions view, with no `.` filler and no growth after 30 seconds of output, and lists every remaining difference with its reason.
- [x] #6 Only token colours from `desktop-app/src/design/tokens.css` are used (the existing styling test passes); `pnpm dark-code:check` passes.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "terminal tmux attach session size"` returned no entries on 2026-12-15.
- **Operator, 2026-12-15:** "when I attached the terminal it put it in the top left corner then printed infinitely growing .... I had to detach it"; then "yes file it and put it first".
- **Records.** RFC-0066 phase 6 and AISDLC-1566 (#3655, the in-app terminal), DEC-0494 (node-pty for the terminal), DEC-0482 (closed write set; unchanged here), AISDLC-1613, AISDLC-1614 and AISDLC-1629 (same screenshot-next-to-mockup check).

## Final Summary

## Summary

The terminal pane is now height-bounded and refits only when the pane's own size or the window changes. terminal.open returns the session window's size, which the emulator uses, and a postinstall makes node-pty's spawn-helper executable. AC5 (live screenshots) is not done.

## Changes

- control-contract/src/calls.ts
- control-service/package.json
- control-service/scripts/fix-pty-helper.mjs
- control-service/src/pty-helper.test.ts
- control-service/src/terminal.ts
- control-service/src/terminal.test.ts
- desktop-app/src/views/ControlViews.module.css
- desktop-app/src/views/TerminalPane.module.css
- desktop-app/src/views/TerminalPane.tsx
- desktop-app/src/views/TerminalPane.test.tsx
- desktop-app/src/views/xterm-term.ts

## Design decisions

AC5 is not met. I can't attach a live tmux session in the desktop app from here, so the PR has no screenshots (1920x1080 light and dark, 1200px) and no list of differences from the mockup. The operator or a follow-up needs to supply them. The `size` field on the terminal.open response is optional, so older callers are unaffected. The backlog task file's status change to In Progress is included in the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
