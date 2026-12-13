---
id: AISDLC-1602
title: 'feat(desktop-app): apply Impeccable to the desktop app (PRODUCT.md, DESIGN.md, audit and critique fixes, detect gate in CI)'
status: To Do
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - desktop-app
  - design-system
dependencies:
  - AISDLC-1600
references:
  - desktop-app/src/App.tsx
  - desktop-app/src/views/index.tsx
  - desktop-app/package.json
  - .github/workflows/ai-sdlc-gate.yml
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
priority: high
dispatchable: false
---

## Description

The operator asked for the desktop app's design to be done with **Impeccable** (https://impeccable.style/, `pbakaus/impeccable`, Apache-2.0): a design skill for coding agents with a command vocabulary (`init`, `document`, `shape`, `critique`, `audit`, `polish`, `typeset`, `colorize`, `layout`, `harden`, `extract`, ...) and a rule-based detector, `npx impeccable detect`, with 63 checks against common AI-design mistakes (Inter for everything, purple-to-blue gradients, cards nested in cards, grey text on colored backgrounds, cramped padding, skipped headings, and so on). AISDLC-1600 builds the design system (tokens, components, gallery export) without naming Impeccable; this task puts it through Impeccable before the mockup walkthrough.

Impeccable 4.9.2 is installed as a Claude Code plugin at user scope on the operator's machine (`impeccable@impeccable`, marketplace `pbakaus/impeccable`). It is guidance and tooling only: nothing is loaded by the app at runtime.

**Scope.**

1. **Context files.** Run `/impeccable init` for the desktop app and commit `desktop-app/PRODUCT.md` (users: the operator running an AI-SDLC hierarchy on one machine; purpose: one control pane over projects, decisions, RFCs, issues, sessions and worktrees per RFC-0066 section 3; platform: desktop, Tauri on macOS, Windows and Linux; principles: dense developer tool, keyboard-first, dark and light themes, as chosen by the operator for AISDLC-1600). Run `/impeccable document` and commit `desktop-app/DESIGN.md` describing the AISDLC-1600 tokens and components. Link both from `desktop-app/src/design/README.md`.
2. **Evaluate.** Run `/impeccable audit` and `/impeccable critique` on the design system, the gallery and every view. Put both reports (scores and findings) in the PR body.
3. **Fix.** Apply the findings to tokens, components and views, using `typeset`, `colorize`, `layout`, `harden` and `polish` where they apply. A finding not fixed is listed in the PR body with the reason.
4. **CI gate.** `npx impeccable detect desktop-app/src` (pinned to an exact version in `desktop-app/package.json` devDependencies, not `npx` from the network at run time) runs in the desktop-app job of `ai-sdlc-gate.yml` and fails the job on any finding. A finding that is accepted on purpose is listed in a committed ignore file with a one-line reason each.
5. **Gallery export.** Re-run the AISDLC-1600 gallery export after the fixes so the planner's mockup is built from the corrected system.

**Out of scope.** Enabling Impeccable's automatic design hook (its SessionStart and PostToolUse `Edit|Write` hooks) at project level: that is a settings change for the operator, not for this task; a developer session that has the plugin loaded may use its commands. Live mode (it injects a picker into a dev server; never into the Tauri build). New views or behaviour; the feature tasks AISDLC-1565, 1566 and 1568 (held for the mockup walkthrough).

**Held (planner, 2026-12-13).** `dispatchable: false`: Impeccable's `init` and `document` are interviews that stop and ask the user (version 4.9.2 `reference/init.md` step 3, `reference/document.md` step 3), so an executor cannot run them. The operator chose to run both in the planner session after AISDLC-1600 lands. The planner then narrows scope item 1 to committing those two files as given and sets the task dispatchable again.

## Acceptance Criteria

- [ ] #1 `desktop-app/PRODUCT.md` and `desktop-app/DESIGN.md` exist, written by Impeccable's `init` and `document`, and are linked from `desktop-app/src/design/README.md`.
- [ ] #2 The PR body has the `audit` and `critique` reports before and after the fixes, with each unfixed finding and its reason.
- [ ] #3 `npx impeccable detect desktop-app/src` reports no findings, apart from those in the committed ignore file, each with a reason.
- [ ] #4 The Impeccable CLI is a pinned devDependency of `desktop-app`, and the CI desktop-app job runs `detect` and fails on a finding (show a red run on a seeded violation, then revert it).
- [ ] #5 The AISDLC-1600 checks still pass: contrast test in both themes, no literal style values, CSP unchanged, no remote origin in `dist/`.
- [ ] #6 The gallery export is regenerated; the PR body has screenshots of the project list, Decisions, RFCs and Sessions in both themes after the fixes.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass; coverage floors hold.

## Context

- **Knowledge store.** `cli-context query "impeccable design"` returned no entries on 2026-12-13.
- **Source.** Operator in the planner session, 2026-12-13: "I thought I asked for impeccable design https://impeccable.style/"; the operator approved this task as a follow-up to AISDLC-1600 (which was already running) and the mockup walkthrough on Impeccable in the planner session.
- **Sequencing.** After AISDLC-1600 (same files). The planner's mockup walkthrough follows this task; AISDLC-1565 (and through it 1566, 1568) stays `dispatchable: false` until the walkthrough.
