---
id: AISDLC-1569
title: 'delete the terminal UI (RFC-0066 phase 9)'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-9
  - pipeline-cli
  - removal
dependencies:
  - AISDLC-1557
  - AISDLC-1558
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - pipeline-cli/package.json
  - docs/concepts/operator-tui.md
priority: low
---

## Description

RFC-0066 OQ-6 (DEC-0483, confirmed in DEC-0493): "The terminal UI is deleted once its analytics modules that other code imports have been moved out of `pipeline-cli/src/tui/`." AISDLC-1558 and AISDLC-1557 are that precondition.

**Precondition check, first.** Search for non-test imports of `pipeline-cli/src/tui/` from outside it. If any remains, stop and report it; do not move code in this task.

**Scope.**

- Delete `pipeline-cli/src/tui/`, its tests, `pipeline-cli/bin/cli-tui.mjs` and `pipeline-cli/bin/cli-tui-corpus.mjs`, their `bin` entries, and the dependencies only the terminal UI used (`ink` and whatever else no other file imports; `react` stays only if another file of `pipeline-cli` imports it). Regenerate the lockfile.
- `cli-tui-corpus`: if its function is used outside the terminal UI (a script, a workflow, a doc that tells an operator to run it), keep that function as a plain command and say so in the PR body; otherwise delete it.
- Remove or rewrite every reference: commands and docs that tell a person to run the terminal UI, `docs/concepts/operator-tui.md` (replace by a short page that says the terminal UI was removed and names `cli-hierarchy status` and, once it exists, the desktop app), configuration keys only the terminal UI read, and the feature flag in `tui/feature-flag.ts`.
- Before renaming, moving or deleting a path, run `grep -rl "<old path>" backlog/` and fix inbound references in the same commit (backlog drift gate).
- RFC-0013 gets a pointer under its tier table stating the operator's boundary rule (a feature is enterprise when it is collaborative across a team or needs server-side resources that cost money; DEC-0487) and that the terminal dashboard is removed by RFC-0066. No tier row is rewritten.

## Acceptance Criteria

- [x] #1 The precondition search is in the PR body with empty output.
- [x] #2 `pipeline-cli/src/tui/` and the two bin files do not exist; `pipeline-cli/package.json` has no `bin` entry for them and no dependency that only they used (the PR body lists each removed dependency and the search that shows no other importer).
- [x] #3 `pnpm build`, `pnpm test`, `pnpm lint` and `pnpm dark-code:check` pass; the dark-code baseline does not grow.
- [x] #4 No file under `docs/`, `ai-sdlc-plugin/` or `backlog/tasks/` tells a reader to run the terminal UI (grep in the PR body); `backlog-drift` passes.
- [x] #5 RFC-0013 carries the pointer and no changed tier row; `pnpm rfc:check` passes.
- [x] #6 The PR body states what was done with `cli-tui-corpus` and why.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), OQ-6, Implementation Plan phase 9.
- **Decisions.** DEC-0483 (delete, behind its precondition), confirmed by the operator in DEC-0493; DEC-0487 (the boundary rule). No tier row or price changes: those are the operator's.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Deleted the terminal UI: `pipeline-cli/src/tui/`, both bin files and their `bin` entries, the root `tui` script, and the `ink`, `react`, `@types/react`, `ink-testing-library` and `string-width` dependencies. Docs, RFC-0013 pointer, baselines and backlog references are updated. The tui import-boundary test, `usage/pane-data.ts` and its test are also deleted. The draft PR is open.

## Changes

- pipeline-cli/src/tui (deleted)
- pipeline-cli/bin/cli-tui.mjs (deleted)
- pipeline-cli/bin/cli-tui-corpus.mjs (deleted)
- pipeline-cli/package.json
- package.json
- pnpm-lock.yaml
- docs/concepts/operator-tui.md
- spec/rfcs/RFC-0013-product-first-implementation-strategy.md
- .ai-sdlc/dark-code-baseline.json
- scripts/clock-baseline.json

## Design decisions

cli-tui-corpus was deleted: it only aggregated `_tui/events.jsonl`, which only the terminal UI wrote, and no script, workflow or doc outside the terminal UI told anyone to run it. `usage/pane-data.ts` and its test were deleted so the dark-code baseline would not grow. The `AI_SDLC_TUI_TELEMETRY` flag stays in `src/quality/feature-flag.ts` because `decisions-writer.ts` still reads it. I left `ai-sdlc-plugin/mcp-server/npm-shrinkwrap.json` alone, since it pins a published version. I ran the verification commands plus `pnpm dark-code:check`, `pnpm rfc:check` and `npx backlog-drift check` before the commit; all passed.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
