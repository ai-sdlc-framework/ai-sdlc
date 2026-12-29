---
name: AI-SDLC Desktop
description: A dense control room for one operator's AI-SDLC sessions, decisions and failures.
colors:
  signal-indigo-light: "#3547c4"
  signal-indigo-hover-light: "#2a3aa3"
  on-accent-light: "#ffffff"
  paper-gray-bg-light: "#f6f6f8"
  paper-surface-light: "#ffffff"
  paper-surface-raised-light: "#ffffff"
  paper-hover-light: "#eceef2"
  paper-selected-light: "#e3e8fc"
  ink-light: "#16171a"
  ink-muted-light: "#50525a"
  divider-light: "#d9dade"
  control-edge-light: "#767780"
  danger-light: "#b3261e"
  danger-hover-light: "#8f1d17"
  on-danger-light: "#ffffff"
  waiting-fg-light: "#7a4a00"
  waiting-bg-light: "#fdf1d6"
  waiting-solid-light: "#a86200"
  running-fg-light: "#0b4f8a"
  running-bg-light: "#dcecfb"
  running-solid-light: "#1a6fc2"
  held-fg-light: "#5b3a9e"
  held-bg-light: "#ece4fa"
  held-solid-light: "#7a52cc"
  failed-fg-light: "#9b1c1c"
  failed-bg-light: "#fbe1e1"
  failed-solid-light: "#c62828"
  done-fg-light: "#17622f"
  done-bg-light: "#dcf3e3"
  done-solid-light: "#1f8a3f"
  signal-indigo-dark: "#8b9bff"
  signal-indigo-hover-dark: "#a9b5ff"
  on-accent-dark: "#0f1012"
  graphite-bg-dark: "#0f1012"
  graphite-surface-dark: "#17181b"
  graphite-surface-raised-dark: "#1e2024"
  graphite-hover-dark: "#26282d"
  graphite-selected-dark: "#262d4f"
  ink-dark: "#ececef"
  ink-muted-dark: "#a1a3ad"
  divider-dark: "#2c2e34"
  control-edge-dark: "#7d7f89"
  danger-dark: "#ff8a80"
  danger-hover-dark: "#ffa8a0"
  on-danger-dark: "#1a0505"
  waiting-fg-dark: "#f5c26b"
  waiting-bg-dark: "#3a2a0a"
  waiting-solid-dark: "#e0a030"
  running-fg-dark: "#8ec5ff"
  running-bg-dark: "#0f2a45"
  running-solid-dark: "#4aa0f0"
  held-fg-dark: "#c9b3ff"
  held-bg-dark: "#2a1f4a"
  held-solid-dark: "#a07cf0"
  failed-fg-dark: "#ff9d9d"
  failed-bg-dark: "#451515"
  failed-solid-dark: "#ff6060"
  done-fg-dark: "#7fe0a0"
  done-bg-dark: "#0f3a1e"
  done-solid-dark: "#3fc06a"
typography:
  headline:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.25
  title:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.25
  body:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.5
    letterSpacing: "0.04em"
  mono:
    fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: "0.25rem"
  md: "0.375rem"
  lg: "0.625rem"
  pill: "62.5rem"
spacing:
  "1": "0.25rem"
  "2": "0.5rem"
  "3": "0.75rem"
  "4": "1rem"
  "5": "1.5rem"
  "6": "2rem"
  "7": "3rem"
components:
  button-primary:
    backgroundColor: "{colors.signal-indigo-light}"
    textColor: "{colors.on-accent-light}"
    rounded: "{rounded.md}"
    padding: "0.25rem 0.75rem"
    height: "2rem"
  button-primary-hover:
    backgroundColor: "{colors.signal-indigo-hover-light}"
  button-secondary:
    backgroundColor: "{colors.paper-surface-light}"
    textColor: "{colors.ink-light}"
    rounded: "{rounded.md}"
    padding: "0.25rem 0.75rem"
    height: "2rem"
  button-secondary-hover:
    backgroundColor: "{colors.paper-hover-light}"
  button-ghost:
    textColor: "{colors.ink-light}"
    rounded: "{rounded.md}"
    padding: "0.25rem 0.75rem"
    height: "2rem"
  button-ghost-hover:
    backgroundColor: "{colors.paper-hover-light}"
  button-danger:
    backgroundColor: "{colors.danger-light}"
    textColor: "{colors.on-danger-light}"
    rounded: "{rounded.md}"
    padding: "0.25rem 0.75rem"
    height: "2rem"
  button-danger-hover:
    backgroundColor: "{colors.danger-hover-light}"
  menu-item:
    textColor: "{colors.ink-light}"
    rounded: "{rounded.md}"
    padding: "0.25rem 0.75rem"
    height: "2rem"
  menu-item-selected:
    backgroundColor: "{colors.paper-selected-light}"
  list-row:
    backgroundColor: "{colors.paper-surface-light}"
    textColor: "{colors.ink-light}"
    padding: "0.25rem 0.75rem"
    height: "2rem"
  list-row-hover:
    backgroundColor: "{colors.paper-hover-light}"
  status-badge-waiting:
    backgroundColor: "{colors.waiting-bg-light}"
    textColor: "{colors.waiting-fg-light}"
    rounded: "{rounded.pill}"
    padding: "0 0.5rem"
  text-field:
    backgroundColor: "{colors.paper-surface-light}"
    textColor: "{colors.ink-light}"
    rounded: "{rounded.md}"
    padding: "0.25rem 0.75rem"
    height: "2rem"
  card:
    backgroundColor: "{colors.paper-surface-light}"
    textColor: "{colors.ink-light}"
    rounded: "{rounded.lg}"
    padding: "0.75rem 1rem"
  dialog:
    backgroundColor: "{colors.paper-surface-raised-light}"
    textColor: "{colors.ink-light}"
    rounded: "{rounded.lg}"
    padding: "1rem 1.5rem"
    width: "30rem"
---

# Design System: AI-SDLC Desktop

## Overview

**Creative North Star: "The Control Room"**

Many things are in view at once, and the one that needs a person stands out. The window is a wall of
readouts: projects on the left, one project's menu beside them, dense rows of state in the content
pane. The operator glances at it between other work and knows in a second whether anything waits.

The voice is quiet, exact and dense. Nothing is on screen that is not state or an action. Color
means status and never decoration: a tint of amber, blue, violet, red or green is a claim about an
item, so no surface carries one for looks. The single accent, Signal Indigo, marks the primary
action, the selection and the focus ring, and nothing else.

This system rejects the marketing-style SaaS dashboard: large metric cards, gradients, hero numbers
and decorative charts. A figure here sits in a row next to its id and its age, at body size.

**Key Characteristics:**

- Compact: controls and rows are 2rem high; body text is 0.875rem.
- Flat: 1px borders separate surfaces; a shadow means the thing floats.
- Two themes with the same structure, Paper Gray (light) and Graphite (dark), following the
  operating system with a manual override.
- Five status colors, each always shown as a dot and a word together.
- Keyboard first: every interactive element shows a 2px Signal Indigo focus ring.
- System fonts only; monospace for ids, code and logs.

## Colors

A cool, near-neutral gray field with one indigo accent and five status hues. Every value has a light
and a dark form (the `-light` and `-dark` tokens); the test `tokens.test.ts` holds every text, status
and control pair to WCAG 2.2 AA contrast in both themes.

### Primary

- **Signal Indigo** (`signal-indigo-light`, `signal-indigo-dark`): the primary button, links, the
  border of a selected menu entry or pressed toggle, the check dot of a chosen menu option, and the
  focus ring. Its hover form darkens in light and lightens in dark. Text on it uses `on-accent`.

### Secondary

- **Danger Red** (`danger-light`, `danger-dark`): a destructive action only, as a filled button or
  the text of a destructive menu entry. It is not the Failed status color; the two never substitute
  for each other.

### Tertiary

The status set. Each state has three values: `-fg` for text, `-bg` for the badge tint, `-solid` for
the dot.

- **Waiting amber**: an item waits for a person. Also the connection light before the service answers.
- **Running blue**: work is in progress.
- **Held violet**: paused by a hold or a dependency.
- **Failed red**: failed, or the connection has a problem.
- **Done green**: finished or landed; also the connected light.

### Neutral

- **Paper Gray / Graphite background** (`paper-gray-bg-light`, `graphite-bg-dark`): the window
  behind everything, and the per-project menu column.
- **Surface** (`paper-surface-light`, `graphite-surface-dark`): the title bar, the project sidebar,
  lists, tables, cards and fields.
- **Raised surface** (`paper-surface-raised-light`, `graphite-surface-raised-dark`): menus and
  dialogs. In light it equals the surface and the shadow carries the lift; in dark it is one step
  lighter.
- **Hover and Selected** (`paper-hover`, `paper-selected`, `graphite-hover`, `graphite-selected`):
  the hover and the selected state of a row or menu entry. Selected is an indigo-tinted neutral.
- **Ink and Muted Ink** (`ink`, `ink-muted`): body text; secondary text, table headers and row
  metadata.
- **Divider** (`divider`): decorative 1px lines between rows and around panels.
- **Control Edge** (`control-edge`): the 1px edge of a field or secondary button, at 3:1 against the
  surface.

### Terminal

The in-app terminal takes its background, text, cursor and selection from Window, Ink and the
selected-row fill, and its 16 ANSI colors from `--terminal-ansi-*`. The dark set is the xterm.js
default except the two blacks; the light set is darkened for a light background.

### Named Rules

**The Status-Only Rule.** Amber, blue, violet, red and green appear only where they state the
condition of something: a status badge, the connection light, an error block (Failed), a notice
(Waiting), and the added, removed and hunk lines of a diff (Done, Failed, Running). No heading,
icon, chart or plain background uses them for emphasis.

**The One Accent Rule.** Signal Indigo is the only non-status hue. A second accent is not added;
emphasis comes from weight, position and the selected tint.

**The Dot-and-Word Rule.** A status is never shown by color alone: the badge carries a dot and the
state word.

## Typography

**Display Font:** none; the scale stops at Headline.
**Body Font:** the system sans stack (system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial)
**Label/Mono Font:** the system monospace stack (ui-monospace, SF Mono, Menlo, Consolas, Liberation Mono)

**Character:** the operating system's own interface type, so the app reads as part of the desktop.
No font is loaded; the content-security policy forbids it.

### Hierarchy

- **Headline** (600, 1.25rem, 1.25): the heading of a view (`h1`, `h2`). The scale also defines
  1.5rem (`--font-size-2xl`) for rare use.
- **Title** (600, 1rem, 1.25): a section heading (`h3`), a dialog title, the app name in the title
  bar (with 0.04em letter spacing).
- **Body** (400, 0.875rem, 1.5): everything else. The token `--size-measure` holds prose to 72ch. Buttons use weight 500;
  a selected menu entry uses 600.
- **Label** (600, 0.75rem, 0.04em, uppercase): table headers and the headings of the sidebar
  columns, in Muted Ink. Status badges and tooltips use 0.75rem without uppercase.
- **Mono** (400, 0.8125rem): task, decision and PR ids in rows; code, logs and diffs.

### Named Rules

**The Ids-in-Mono Rule.** An identifier the operator could type into the CLI (a task id, a decision
id, a branch, a command) is set in monospace.

**The Muted-not-Italic Rule.** Emphasis by `em` renders as Muted Ink in upright type; italics are
not used.

## Layout

A fixed frame with fluid content. A 2.5rem title bar spans the window: app name, connection status,
actions. Below it, a row of panes: the project sidebar (15rem), the per-project menu column (15rem,
on the background color), and the content pane, which takes the rest and scrolls on its own. Panes
are divided by 1px lines, not gaps.

Spacing is a 0.25rem scale (`1` to `7`: 0.25, 0.5, 0.75, 1, 1.5, 2, 3rem). Rows and controls pad
0.25rem by 0.75rem inside a 2rem minimum height; the content pane pads 1rem by 1.5rem; blocks stack
with 0.5rem between them. Cards placed side by side keep a 14rem minimum width and scroll
horizontally before they shrink below it. Fixed sizes: dialog 30rem, menu 12rem minimum, code block
24rem maximum height.

The app is a desktop window; there are no mobile breakpoints.

**The Rows-before-Cards Rule.** A collection is a list or a table of 2rem rows. A card holds one
bounded subject (a detail, a group of settings), not one item of a collection.

## Elevation & Depth

Flat, with borders doing the work. Surfaces at rest are separated by 1px Divider lines and by the
step between background and surface. Shadows are reserved for what floats above the page.

### Shadow Vocabulary

- **Resting** (`--shadow-sm`: `0 1px 2px` at 8% ink in light, 40% black in dark): a card. A hairline
  of lift, not a floating effect.
- **Popover** (`--shadow-md`: `0 4px 12px` at 12% / 50%): menus and tooltips.
- **Modal** (`--shadow-lg`: `0 12px 32px` at 20% / 60%): a dialog, above a scrim (45% ink in light,
  60% black in dark).

### Named Rules

**The Floats-Only Rule.** A visible shadow means the element sits above the page and will go away:
a menu, a tooltip, a dialog. Nothing in the page flow gains a shadow on hover or selection.

## Shapes

Small, consistent corners and 1px edges. Controls, menu entries and menus use 0.375rem (`md`);
panels (lists, cards, dialogs) use 0.625rem (`lg`); tooltips and the entries inside a popup menu use
0.25rem (`sm`); status badges and dots are fully round (`pill`). Tables are square. Borders are
always 1px; the focus ring is a 2px outline offset by 2px.

## Components

Compact and exact: 2rem controls and rows, small radii, state changes in 100ms on one easing curve
(`cubic-bezier(0.2, 0, 0, 1)`), nothing bounces. Under `prefers-reduced-motion` every duration is
zero.

### Buttons

- **Shape:** gently rounded (0.375rem), 2rem minimum height, 0.25rem by 0.75rem padding, weight 500.
- **Primary:** Signal Indigo fill with `on-accent` text. One per view or dialog.
- **Placement (AISDLC-1607):** in every form, dialog and card with actions, the primary button is the
  rightmost and Cancel sits left of it. The dialog test enumerates the app's dialogs.
- **Secondary:** surface fill with a Control Edge border.
- **Ghost:** no fill or border; for toolbar and row actions.
- **Danger:** Danger Red fill; destructive actions only.
- **Hover / Focus:** hover changes the fill (indigo-hover, or the Hover neutral) over 100ms; focus
  shows the 2px ring. A pressed toggle (secondary or ghost) takes the Selected tint and an indigo
  border. Disabled is 55% opacity.
- **Group:** buttons 0.25rem apart acting as one control.

### Status badges

- **Style:** a pill with the state's tint as background, its `-fg` as text (0.75rem, weight 500) and
  a 0.5rem dot in its `-solid`.
- **State:** exactly five: waiting, running, held, failed, done. Words from the service map onto
  these through `statusOf`; no sixth color is added.

### Lists and tables

- **Rows:** 2rem minimum, 1px Divider between rows, inside a panel with a 1px border and 0.625rem
  corners. Hover takes the Hover neutral; a selected row takes the Selected tint. A row leads with
  its id in monospace, then the title, then metadata in Muted Ink, and may open a detail below.
- **Tables:** square, same row height and dividers; headers are uppercase Labels in Muted Ink.

### Cards

- **Corner Style:** 0.625rem.
- **Background:** surface, with a 1px Divider border.
- **Shadow Strategy:** Resting only (see Elevation & Depth).
- **Internal Padding:** 0.75rem by 1rem; an optional title above the content.

### Inputs

- **Style:** surface fill, 1px Control Edge border, 0.375rem corners, 2rem minimum height, 14rem
  minimum width.
- **Focus:** the 2px Signal Indigo ring, offset 2px.
- **Toolbar:** a field and its buttons on one line, 0.5rem apart.

### Navigation

- **Title bar:** 2.5rem, surface color, a 1px line below; the app name, a connection status line
  with a status-colored light (announced when it reports a problem), then actions.
- **Sidebar and menu column:** entries are full-width 2rem buttons with 0.375rem corners. Hover
  takes the Hover neutral; the selected entry takes the Selected tint, an indigo border and weight
  600. Column headings are uppercase Labels.
- **Running sessions:** under Sessions, one indented monospace entry per session that is not
  stopped: planner, dispatch, then the executors. It opens Sessions with that session attached.

### Project rail and back link

- **Rail (AISDLC-1607):** inside a project the projects list is a 3.5rem rail: a Waiting tile with
  its count in the waiting color, then a two-letter tile per project with its status dot. `»` or
  Cmd+B shows the names; `« Collapse` hides them. The Waiting home shows the full list.
- **Back link:** a reference to another item opens it in its own view, with `← <id> <title>` and an
  `Esc` hint at the top. Esc or the link returns to the previous view with the same item open. One
  step only; a menu entry or a project drops it. Views call `useNavigate()` from `src/nav.tsx`.

### Plan progress

- **Overview (AISDLC-1843):** above the plan list, "n of m plans implemented", one bar split by
  stage, a legend entry per stage with its count that filters the list, and the next step. Retired
  plans are not counted. "Built, not closed" is hatched.
- **Split (AISDLC-1853):** from 1200px the plan list and the plan detail have a splitter between
  them, as in Decisions and Memories. Task rows in the detail wrap inside their box.
- **Rows:** id, title, a small bar with landed/total tasks (or "no tasks"), and the next step under
  the title. A bar has its numbers as text and as its accessible name; color is never alone.

### Plan reader

- **Where (AISDLC-1816):** "Read the full plan" puts the document in the content area in place of
  the list. A bar at the top holds Back (also Esc), Contents and the plan id. Back returns to the
  same plan and list position.
- **Text:** rendered Markdown over the whole width of its column; tables and code scroll sideways
  in their own block. The frontmatter is not shown.
- **Outline:** the headings beside the text, in order. In a narrow pane it folds away and Contents
  opens it.
- **Scrolling:** the content pane is the only vertical scroll area. The whole document is read at
  once.

### Overlays

- **Dialog:** 30rem wide, centered over the scrim, raised surface, 0.625rem corners, Modal shadow;
  actions right-aligned at the bottom. Focus is trapped; Escape closes.
- **Menus:** raised surface, 1px border, Popover shadow, 12rem minimum; entries 2rem high with room
  on the left for the indigo check dot; the highlighted entry takes the Selected tint; a destructive
  entry is in Danger Red text. Arrow keys move, Enter chooses.
- **Tooltip:** inverted (Ink background, background-colored text), 0.75rem, 0.25rem corners.

### States and code

- **Empty:** Muted Ink text inside a dashed Control Edge border.
- **Loading:** a 1rem ring spinner with a Signal Indigo arc (one turn in 900ms) beside the text.
- **Error:** the Failed tint and text with a Failed dot; announced as an alert, and never replaced
  by an empty state.
- **Notice:** a side remark on the Waiting tint.
- **Code block:** monospace (0.8125rem) on a bordered surface with 0.375rem corners, up to 24rem
  high before it scrolls; in a diff, added lines take the Done tint, removed lines the Failed tint,
  and hunk headers the Running text color.
- **Key-value list:** label and value pairs for settings and details: a 14rem label column in
  Muted Ink, 2rem rows, 1px Divider between pairs.

## Do's and Don'ts

### Do:

- **Do** take every color, size, space, radius, shadow and duration from `tokens.css`; the test
  `tokens.test.ts` fails a literal value in any other stylesheet and an inline `style`.
- **Do** show a collection as 2rem rows with the id in monospace first.
- **Do** show a status as a dot and a word, in one of the five states.
- **Do** keep one primary button per view or dialog.
- **Do** give every interactive element the 2px Signal Indigo focus ring, and build overlays on the
  Radix primitives already wrapped in `Overlays.tsx`.
- **Do** add the contrast pairs of a new color token to `tokens.test.ts`, for both themes.
- **Do** keep both themes structurally identical; only the color and shadow values differ.

### Don't:

- **Don't** build a marketing-style SaaS dashboard: no large metric cards, gradients, hero numbers
  or decorative charts.
- **Don't** use a status color for decoration or emphasis, or Danger Red for a failed state.
- **Don't** add a second accent hue.
- **Don't** put a shadow on anything in the page flow, or add one on hover.
- **Don't** load a font, an icon font or any remote asset; the content-security policy forbids it.
- **Don't** animate a state change for longer than 180ms or with a bounce; the loading spinner is
  the only continuous motion. Under reduced motion nothing animates.
- **Don't** use italics, or uppercase outside Labels.
