---
id: AISDLC-1600
title: 'feat(desktop-app): a design system for the desktop app (tokens, themes, components) applied to every view'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - desktop-app
  - design-system
dependencies:
  - AISDLC-1599
references:
  - desktop-app/src/App.tsx
  - desktop-app/src/main.tsx
  - desktop-app/src/views/index.tsx
  - desktop-app/src/views/use-view.tsx
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/views/ControlViews.tsx
  - desktop-app/index.html
  - desktop-app/package.json
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
priority: high
---

## Description

The desktop app (RFC-0066 phase 4: AISDLC-1562, 1563, 1564) renders unstyled HTML: browser-default buttons, bullets, Times-style headings, no layout. The operator, 2026-12-13: "this application has no design system, we need to set up impeccable design for this application". The operator chose the direction and the order in the planner session that day:

- **Direction: a dense developer tool** (in the manner of Linear or Raycast, without copying either). Dark and light themes that follow the OS setting; compact rows; a clear type scale; keyboard-first; one consistent set of status colors for waiting, running, held, failed and done.
- **Order: design system first.** AISDLC-1565 (write actions), and through it 1566 (terminal) and 1568 (notices), wait for this task so they build on its components.

**Technical basis (planner, class a).** Design tokens as CSS custom properties: color, type, spacing, radius, elevation and motion, with dark and light values. Component styles in CSS Modules (supported by Vite, no new build step). Radix UI primitives for interactive components that need correct focus and keyboard behaviour (tabs or navigation, dialog, dropdown, tooltip, scroll area). No CSS-in-JS runtime, no external fonts or CDNs: the system font stack plus a bundled monospace font only if its license allows it. All of this has to work under the existing content-security policy (`style-src 'self' 'unsafe-inline'`, no remote origins).

**Scope.**

1. `desktop-app/src/design/`: the tokens (`tokens.css`, dark and light via `prefers-color-scheme`, with a `data-theme` override), the global reset and base type, and a short `README.md` saying which token to use for what.
2. Components, each with a test: app shell (title bar area, project sidebar, per-project menu, content pane), menu item with a selected state, button (primary, secondary, ghost, danger), status badge (the five states), list row and table, card or panel, empty, loading and error states (replacing the bare paragraphs from `PagedBody` and `LoadedBody`), a code or monospace block for RFC text, diffs and logs, and a key-value list for settings.
3. Apply them to every existing view: project list, the menu, Decisions, RFCs and features, Issues, Knowledge, Memories, Sessions, Worktrees, Settings, and the connection status line. No view keeps browser-default styling.
4. Accessibility: WCAG 2.2 AA contrast for text and status colors in both themes (a test checks the token pairs); visible `:focus-visible` rings; the whole app reachable by keyboard; `prefers-reduced-motion` respected.
5. A view of every component in both themes (a gallery route or a test-rendered snapshot page), so later tasks reuse components and do not restyle by hand.
6. A static gallery export: one command (for example `pnpm --filter @ai-sdlc/desktop-app gallery:export`) writes a single self-contained HTML file with the tokens, every component and every view rendered with sample data, in both themes, needing no running service. The planner uses it to build the design mockup reviewed with the operator before AISDLC-1565, 1566 and 1568 start.

Out of scope: new views or behaviour; write actions (AISDLC-1565); the terminal (AISDLC-1566); notices (AISDLC-1568); icons beyond a small bundled set the components need.

## Acceptance Criteria

- [ ] #1 Tokens exist as CSS custom properties with dark and light values; no component or view uses a literal color, font size or spacing value (a lint rule or test enforces it, for example a stylelint rule on the CSS Modules or a grep test).
- [ ] #2 The components in scope item 2 exist with tests; interactive ones are built on Radix primitives and pass keyboard-navigation tests.
- [ ] #3 Every view in scope item 3 uses the components; no browser-default button, list bullet or heading style remains (screenshot or DOM test per view).
- [ ] #4 A test asserts WCAG AA contrast (4.5:1 text, 3:1 large text and UI) for every foreground and background token pair, in both themes.
- [ ] #5 The theme follows the OS setting and can be overridden; both themes render in the gallery.
- [ ] #6 The content-security policy in `desktop-app/index.html` is unchanged, and the built bundle loads nothing from a remote origin (test on `dist/`).
- [ ] #7 The PR body has screenshots of the project list, Decisions, RFCs and Sessions in both themes, taken from the Tauri dev build.
- [ ] #8 `desktop-app/src/design/README.md` documents the tokens and components; `pnpm --filter @ai-sdlc/desktop-app build`, `test` and the repo lint pass; coverage floors hold.
- [ ] #9 The gallery export command writes one self-contained HTML file (inline CSS and JS, no external URL, no service connection) showing every component and every view with sample data in both themes; a test runs the export and checks the file loads nothing remote.

## Context

- **Knowledge store.** `cli-context query "desktop app design"` returned no entries on 2026-12-13.
- **Source.** Operator request in the planner session, 2026-12-13, after the first local run of the app; the operator chose the direction (dense developer tool) and the order (design system first, before AISDLC-1565, 1566, 1568).
- **RFC.** RFC-0066 (Signed Off) section 3 sets the views and the left-hand menu but says nothing about visual design; this task adds no behaviour and changes no Open Question.
- **Sequencing.** After AISDLC-1599 (same files). AISDLC-1565 gains a dependency on this task; 1566 and 1568 already wait for 1565.
