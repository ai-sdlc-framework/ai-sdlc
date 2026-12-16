# Desktop app design system

A dense developer tool: compact rows, a clear type scale, dark and light themes that follow the OS
setting, keyboard first, one set of status colors. No CSS-in-JS runtime, no external fonts or CDNs;
everything works under the content-security policy of `index.html`.

Design context (Impeccable, AISDLC-1602): [`PRODUCT.md`](../../PRODUCT.md) (users, purpose, principles) and
[`DESIGN.md`](../../DESIGN.md) (tokens, components, named rules; machine form in `.impeccable/design.json`).
When a token value changes, change it in `tokens.css`, `DESIGN.md` and `design.json` together. CI runs
`pnpm --filter @ai-sdlc/desktop-app design:detect` (`impeccable detect src`) and fails on any finding.

## Rules

- Take every color, size, space, radius, shadow and duration from `tokens.css`. A test
  (`tokens.test.ts`) fails on a hex color, a color function, a length such as `4px` or `1rem`, a
  literal font weight, line height, z-index or duration in any other stylesheet, and on an inline
  `style` in a component or view.
- Style components with a CSS Module (`Name.module.css`) next to the component.
- Reuse a component from `src/design/index.ts`; do not restyle by hand. See all of them in the gallery.
- `tokens.test.ts` checks WCAG 2.2 AA contrast of every text, status and UI color pair in both themes.
  When you add a color token, add its pairs to the test.

## Themes

`tokens.css` holds the light values (the default), the dark values for `prefers-color-scheme: dark`,
and the same dark values under `[data-theme='dark']`. Set `data-theme="light"` or `"dark"` on any
element to force a theme for its subtree; remove it to follow the OS. `ThemeMenu` does this for the
whole app and remembers the choice (`theme.ts`). `prefers-reduced-motion: reduce` sets every motion
token to `0ms`.

## Tokens: which one for what

| Token                                               | Use                                                   |
| --------------------------------------------------- | ----------------------------------------------------- |
| `--color-bg`                                        | the window behind everything                          |
| `--color-surface`, `--color-surface-raised`         | panels, rows, cards; menus and dialogs (raised)       |
| `--color-surface-hover`, `--color-surface-selected` | hover and selected state of a row or menu entry       |
| `--color-text`, `--color-text-muted`                | body text; secondary text                             |
| `--color-border`                                    | decorative dividers                                   |
| `--color-border-strong`                             | the edge of a control (3:1 against the surface)       |
| `--color-accent`, `--color-on-accent`               | the primary action and links; text drawn on it        |
| `--color-focus`                                     | the `:focus-visible` ring                             |
| `--color-danger`, `--color-on-danger`               | destructive action; text drawn on it                  |
| `--terminal-ansi-*`                                 | the 16 ANSI colors of the in-app terminal             |
| `--status-<state>-fg/-bg/-solid`                    | waiting, running, held, failed, done: text, tint, dot |
| `--font-sans`, `--font-mono`                        | the system stacks; monospace for ids, code, logs      |
| `--font-size-xs` .. `--font-size-2xl`               | the type scale (0.75rem to 1.5rem)                    |
| `--space-1` .. `--space-7`                          | spacing; 0.25rem steps up to 3rem                     |
| `--radius-sm/md/lg/pill`                            | corners                                               |
| `--shadow-sm/md/lg`                                 | elevation: card, menu, dialog                         |
| `--motion-fast/base`, `--ease-standard`             | transitions (zero under reduced motion)               |
| `--size-*`                                          | fixed dimensions: title bar, sidebar, row, control    |

## Components

| Component                                            | Use                                                                    |
| ---------------------------------------------------- | ---------------------------------------------------------------------- |
| `AppShell`, `Sidebar`, `MenuColumn`, `ContentPane`   | title bar over a row of panes: projects, per-project menu, content     |
| `ConnectionStatus`                                   | the status line of the title bar; `problem` is announced               |
| `MenuItem`                                           | an entry of a menu; `selected` sets `aria-current` (or `aria-pressed`) |
| `Button`, `ButtonGroup`                              | primary, secondary, ghost, danger; a group acts as one control         |
| `StatusBadge`, `statusOf`                            | the five states as a dot and a word; `statusOf` maps service words     |
| `List`, `ListRow`, `RowId`, `RowMeta`, `Table`       | dense rows with an optional detail; a table for columns                |
| `Card`, `CardRow`                                    | a bordered panel with an optional title; cards side by side            |
| `EmptyState`, `LoadingState`, `ErrorState`, `Notice` | nothing to show; waiting; failed (alert); a side remark                |
| `CodeBlock`                                          | monospace text for RFC text, logs and diffs (`diff` colors +/- lines)  |
| `KeyValueList`                                       | label and value pairs for settings and details                         |
| `TextField`, `Toolbar`                               | a text input; controls on one line                                     |
| `Dialog`, `Tooltip`, `ChoiceMenu`, `ActionMenu`      | Radix primitives: focus trap, Escape, arrow keys, roving focus         |
| `ThemeMenu`                                          | follow the system, light or dark                                       |

Interactive overlays are Radix UI primitives (`@radix-ui/react-dialog`, `-dropdown-menu`,
`-tooltip`). Buttons and menu entries are native `button` elements: they are in the tab order and
work with Enter and Space.

## Gallery

`pnpm --filter @ai-sdlc/desktop-app gallery:export` writes `dist-gallery/index.html` (or the path
given as an argument): one self-contained file with inline CSS and JS, every token, component and
view with sample data, light and dark side by side. It needs no service and loads nothing remote.
