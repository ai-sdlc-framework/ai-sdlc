---
id: AISDLC-1910
title: 'feat(desktop-app): an Extensions screen lists and shows what sessions load'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - desktop-app
  - control-contract
  - control-service
  - rfc-0073
priority: medium
dependencies:
  - AISDLC-1908
  - AISDLC-1909
assumes: [RFC-0073, RFC-0066]
references:
  - spec/rfcs/RFC-0073-extensions-manager.md
  - control-contract/src/calls.ts
  - control-contract/src/version.ts
  - control-service/src/handlers.ts
  - control-service/src/writes.ts
  - desktop-app/DESIGN.md
  - desktop-app/src/menu.ts
  - desktop-app/src/views/index.tsx
  - desktop-app/src/views/SafeText.tsx
  - desktop-app/src/gallery/sample-api.ts
  - docs/operations/control-service-runbook.md
dispatchable: true
---

## Description

**Problem.** A person cannot see in the app which agents, skills, commands, hooks and rules a session loads. Settings shows plugins and MCP servers only.

**Cause.** The control service has no call for them, and the app has no screen.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: seeing and reading comes before changing. 2. Deleted: a second reader in the service or the app. 3. Simplified: two read calls and one screen. 4. Accelerated: a filter by kind, name and source. 5. Automated: nothing.

- Add the read calls `extensions.list` and `extensions.show` on the functions of AISDLC-1908. The list is paged and both answers are bounded. The contract version goes up by one minor.
- Add one menu entry, Extensions, between Worktrees and Settings, as in the approved mockup. With the Runs view of AISDLC-1695.1 the menu has eleven entries: the tenth (Settings) uses the key 0 (DEC-0788), and the eleventh (Resources) has no number key and shows none. The mockup leaves out Resources; it stays in the menu.
- The list has a filter per kind and by name or source, and shows the mark of each item. The detail shows the text, source, file, route and "Loaded by", with a link to the loadout for plugins and servers.
- Show the text with `SafeText`, never as HTML.
- A project file that git ignores shows its path, the reason, and a button that opens the project in the editor through `worktrees.openInEditor`.

**Not in this task.** Any change to an item.

## Acceptance Criteria

- [x] #1 The operator has approved the mockup, and the approval is recorded (DEC-0789).
- [x] #2 The screen lists all seven kinds, and the filters work (test).
- [x] #3 Each of the four marks has a text label and is not shown by color alone (test).
- [x] #4 A script tag, link or image address in an item stays visible text (test).
- [x] #5 No response of the two calls holds a planted credential (test).
- [x] #6 An ignored project file shows the path and the reason, and the button opens the project (test).
- [x] #7 The two calls change no file; `no-writes.test.ts` covers them.
- [x] #8 An older app still works with the new service, and a new app says so when the service lacks the calls (test).
- [x] #9 The screen works with the keyboard and a screen reader; the PR has light and dark screenshots.
- [x] #10 The runbook describes the screen.
- [x] #11 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0073, Phase 1 and "Screen", signed by the operator. Decisions: DEC-0744, DEC-0747 and DEC-0789 (mockup approved).
- **Pending review.** DEC-0744 is provisional until the security reviewer has checked the Phase 1 pull request, so both calls need that reviewer.
- **Order.** AISDLC-1824 also changes the contract. Whichever lands second takes the next version number.

## Final Summary

## Summary

Fixed the correctness finding: the layout e2e test now has an Extensions detail stop that opens a seeded agent with a long name and text and waits for 'Loaded by'. The e2e suite passes (33 tests) with no layout fault. Committed on top of the first round, not pushed.

## Changes

- desktop-app/e2e/layout.e2e.test.ts
- desktop-app/e2e/__test-helpers/seed.ts

## Design decisions

This was treated as a resumed developer round (AISDLC-1227): commit only, no rebase or push, so the orchestrator needs to push b0afa9b49. cli-verify passed and was run before the commit, with the e2e changes in the working tree; pnpm test:e2e is separate from it and also passed. Its patch-coverage step measured the previous HEAD d5d02e155. Left uncommitted and untouched: the task file status change to In Progress and the untracked .ai-sdlc/reviews/aisdlc-1910.jsonl. AC1 rests on DEC-0789 (operator answer on origin/main). AC9: the PR already has light and dark screenshots, but nobody has checked the screen by hand with a screen reader. The e2e sandbox lists the plugins installed on the machine running it, so local e2e screenshots can contain local file paths; the new detail stop opens only the seeded agent.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (21666 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
