# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One operator on one machine, who runs an AI-SDLC session hierarchy (planner, dispatch, executors) on one or more repositories and is the only person who answers its decisions. The operator knows the CLI and its terms. The app is open source, so the operator may be any adopter of ai-sdlc, not only its author; an adopter may have a single project. It is not a team product: shared views, accounts and roles are out (RFC-0066 Non-Goals, DEC-0487).

## Product Purpose

One place where the operator sees, for every project on the machine, what waits for a person, what is running and what failed, and acts on it without a terminal. Success: a waiting decision is found, understood from its evidence and answered in the app; a failed or held item can be followed to its cause.

The app stays open through the working day. Items waiting for a person take the first position everywhere; monitoring comes second; drill-down for debugging comes third.

## Positioning

A thin client of the local control service. It holds no state of its own: the board, the Decision Catalog and the repository stay the source of truth, and every call it makes stays available as a CLI command (RFC-0066 Goals and Non-Goals).

## Operating Context

- A desktop window (Tauri shell, system web view) on macOS, Windows or Linux, next to an editor, terminals and tmux sessions.
- A project list, then one menu per project: Decisions, Plans, Tasks, Knowledge, Memories, Sessions, Runs, Worktrees, Extensions, Settings, Resources (RFC-0066 section 3, RFC-0072, RFC-0073).
- Runs lists each claim of a task, with its conversation and logs; transcript text that looks like a secret is always hidden.
- In-app notices when a decision or an escalation waits for a person, with a direct path to the item. Operating-system notices come from the existing sender, not the app (DEC-0485).
- Drill-down from any failed or held item to its verdict, its escalation file, its log tail and its session.

## Capabilities and Constraints

- Reads through the control service only; the one file the app reads is the service's token file.
- Writes are a closed set (DEC-0482): answer a decision (rationale and a passing evidence ledger required, as in the CLI); `up`, `down`, `restart`; `hold`, `resume`; open a worktree in the editor; open a session in a terminal.
- An interactive terminal attached to one session inside the app (DEC-0492).
- Not an editor, not an agent runner, not the dispatch scheduler, not a replacement for the CLI.
- Content-security policy: no external fonts, no CDNs, no CSS-in-JS runtime.
- Dark and light themes that follow the operating system, with a manual override.
- Terminology: the app uses the words of the CLI and the docs unchanged (decision, drain, hold, executor, verdict, landed).
- Undecided: the signing account for signed builds (AISDLC-1573).

## Brand Commitments

A dense developer tool: compact, keyboard-first, dark and light themes (operator, 2026-12-13, for AISDLC-1600). Name: AI-SDLC. No logo or brand asset is established.

## Evidence on Hand

- The design system: `desktop-app/src/design/` (tokens, components) and its gallery (`pnpm --filter @ai-sdlc/desktop-app gallery:export`).
- The gallery's sample data (`desktop-app/src/gallery/sample-api.ts`). Real project data comes only from a running control service.
- No screenshots, testimonials, customer names or usage figures exist; none may be invented.

## Product Principles

1. What waits for a person comes first.
2. The app shows what the CLI would show: a failure is never summarised away, stale data shows its age, and a figure can be followed to its source.
3. Every action can be done from the keyboard; shortcuts are visible. This is a hard requirement.
4. Density over decoration: more rows on screen before more ornament.
5. The app's words are the CLI's words.

## Accessibility & Inclusion

WCAG 2.2 AA contrast in both themes, checked by a test (`tokens.test.ts`, AISDLC-1600). `prefers-reduced-motion` is honoured. WCAG 2.2 AA is the standard for the whole app: focus, target size and screen-reader semantics as well as contrast.
