---
id: AISDLC-1488
title: "The dispatch host runs a structured reenter request from the planner"
status: To Do
priority: high
labels:
  - pipeline-cli
  - hierarchy
  - plugin
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - pipeline-cli/src/hierarchy/dispatch-caller.ts
  - pipeline-cli/src/cli/dispatch.ts
  - docs/operations/cli-hierarchy.md
  - backlog/tasks/AISDLC-1481 - the planner may run reenter --executor-round on a PR routed to it.md
---

## Description

On 2026-11-30, four task PRs (#3219, #3216, #3203, #3223) sat for hours. Each needed one `cli-dispatch reenter` call:

- `--executor-round` for a rebase and review verdict;
- a resume round for a reused worktree;
- a redevelop round under DEC-0462;
- `--developer-round --note` carrying a planner ruling on an open review major.

`reenter` refuses every caller except the dispatch session (`only the dispatch session may run this command (the caller's role is planner)`). The planner sent the requests to `ai-sdlc-operator-dispatch` by `SendMessage`.

The dispatch session is a model-less host. `classify()` in `ai-sdlc-plugin/hooks/hierarchy/dispatch.ts` knows only five shapes: planner-addressed, `verdict`, `landed`, `status`, and an executor status line. Any other text goes to `default` and becomes an escalation file (`unclassified message from <sender>`). So the requests were written to `escalations/` and never run. The board looked as if dispatch had been asked, but nothing would ever act. Only the operator typing the command in the dispatch pane cleared it.

AISDLC-1481 (PR #3219) lets the planner run `reenter <pr> --executor-round` directly on a PR routed to it. It does not cover `--developer-round --note`, `--decision`, a task-id re-entry, or a PR that is not routed. It was also itself one of the stuck PRs.

**Five-step review (requirements first).**
1. Question: the requirement is "a re-entry the planner decides reaches the board without an operator keystroke". Alternative: widen the AISDLC-1481 role allowance to every `reenter` form. That spreads a dispatch-only write across two callers and races the reconcile pass, which AISDLC-1481 deliberately prevents. Routing the request through the host keeps one writer.
2. Delete: no new message bus and no free-text parsing. A request the host cannot parse still escalates, but it now also tells the sender (see AC #4).
3. Simplify: add one classified shape, a single line `reenter <pr|task-id> [--executor-round|--developer-round] [--decision DEC-NNNN] [--note-file <absolute path>]`, sent by the session the roster names as planner. The host runs `cli-dispatch reenter` with exactly those arguments under its own role, between ticks (never inside a reconcile pass). It replies to the sender with the CLI's result line. Notes are passed only as a file path, so the message line stays parseable. Any other flag is refused.
4. Accelerate: the host's reply goes to the planner session, so a refused or failed re-entry is visible at once, not hours later in `escalations/`.
5. Automate: none beyond the host action. The decision to re-enter stays with the planner.

## Acceptance Criteria
- [ ] #1 `classify()` returns a `reenter` kind for a message matching the documented grammar. The dispatch host runs `cli-dispatch reenter` with those arguments and the board dir, never during a reconcile pass. Unit tests cover each flag form.
- [ ] #2 The request runs only when the sender is the roster's planner session. A request from any other sender, an unknown flag, or a `--note-file` path that is not absolute or not readable is refused, and the refusal is sent back to the sender. Tests cover each refusal.
- [ ] #3 The host replies to the planner with the CLI's outcome (queued manifest, refusal or error text) and notes it in the pane.
- [ ] #4 An unclassified message from the planner still writes the escalation file. It also sends the planner one line saying the message was not acted on and naming the accepted shapes.
- [ ] #5 `docs/operations/cli-hierarchy.md` and the planner command (`ai-sdlc-plugin/commands/planner.md`) document the request shape. Either they replace the manual "ask the dispatch session" guidance in `reenter`'s refusal text, or that text names the request shape.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
