---
title: "Operator TUI (removed)"
description: "The operator terminal UI was removed; use cli-hierarchy status."
---

The operator terminal UI (RFC-0023) was retired on 2026-10-13 and removed in AISDLC-1569, under [RFC-0066](https://github.com/ai-sdlc-framework/ai-sdlc/blob/main/spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md). `cli-tui`, `cli-tui-corpus` and the `AI_SDLC_TUI` flag no longer exist.

- For the roster, tasks and sessions run `cli-hierarchy status`.
- For open decisions use `cli-decisions`, or the [session hierarchy](./session-hierarchy.md) planner session.
- The desktop app of RFC-0066 replaces the terminal dashboard once it ships.
- Original design: [RFC-0023](https://github.com/ai-sdlc-framework/ai-sdlc/blob/main/spec/rfcs/RFC-0023-operator-tui-pipeline-monitoring.md).
