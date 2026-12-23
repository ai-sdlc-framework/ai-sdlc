---
id: AISDLC-1691
title: "feat: one shared log file per component with age and size limits"
status: Done
priority: medium
labels:
  - observability
dependencies: []
assumes:
  - RFC-0071
references:
  - orchestrator/src/structured-logger.ts
  - reference/src/telemetry/logging.ts
  - pipeline-cli/src/telemetry/timings.ts
  - pipeline-cli/src/usage/repo-id.ts
  - pipeline-cli/src/hierarchy/disk-report.ts
  - control-service/src/main.ts
---

## Description

The orchestrator logs to stdout and stderr only, and the control service writes almost nothing, so a failed run cannot be explained afterwards. DEC-0574 and DEC-0578 (RFC-0071 OQ-1 and OQ-6) decide where the log lives and what bounds it; this is RFC-0071 phase 2. The trace id (phase 3) and the `cli-logs` command (phase 4) are separate tasks.

## Context

- DEC-0574, DEC-0578 and their evidence ledgers. Knowledge store: no entry for this topic (`cli-context query`, 2026-12-23).
- The record shape is in RFC-0071, "Log record".
- Three functions derive a repository id. Use `repoIdFor` in `usage/repo-id.ts`: it gives the same value in a worktree and in the main checkout. The ones in `memory-dream/backup.ts` and `dispatch/board-recovery.ts` hash the folder path and do not.

**Five-step review (requirements first).** 1. Requirement questioned: a run must be explainable after its process and worktree are gone. 2. Delete: no new store and no log service. 3. Simplify: JSONL files, appended the way `timings.ts` does it. 4. Accelerate: every component calls the same module. 5. Automate: the module applies the limits itself.

**Fix.** Add one log module to the reference package. It appends to `~/.ai-sdlc/logs/<component>-YYYY-MM-DD.jsonl`. Move `usage/repo-id.ts` into the reference package so the module's callers can all import it (reference cannot import from pipeline-cli). Use the module in the orchestrator's structured logger, pipeline-cli and the control service. The desktop app keeps its own log.

## Acceptance Criteria

- [x] #1 The orchestrator, pipeline-cli and the control service each write records in the RFC-0071 shape to their own daily file. Console output is unchanged.
- [x] #2 `project` comes from `repoIdFor` and is omitted when no repository is known. A test shows the same value from a worktree and from the main checkout.
- [x] #3 Files older than 14 days are deleted, and the oldest files are deleted while the folder is over 500 MB. A writer stops at 100 MB per file and records once that it stopped.
- [x] #4 `attrs` passes an allowlist: no secret, token or prompt text is written. A test proves it with a token-shaped value.
- [x] #5 A failed write never throws into the caller and never changes an exit code.
- [x] #6 `AI_SDLC_LOG_LEVEL` sets the level; the default is `info`.
- [x] #7 The disk report shows the log folder with its own limit.
- [x] #8 Tests write to a temporary folder, never to the real home folder.

## Final Summary

## Summary

The orchestrator, pipeline-cli and control service now write RFC-0071 records to daily files under ~/.ai-sdlc/logs through a new @ai-sdlc/reference/log module, with age, size and level limits, redaction and a disk report row. Draft PR 3898 is open.

## Changes

- reference/src/log/file-log.ts
- reference/src/log/redact.ts
- reference/src/log/repo-id.ts
- reference/src/log/clock.ts
- reference/src/log/index.ts
- reference/src/log/file-log.test.ts
- reference/src/log/repo-id.test.ts
- reference/package.json
- pipeline-cli/src/usage/repo-id.ts
- pipeline-cli/src/telemetry/command-log.ts
- pipeline-cli/src/telemetry/command-log.test.ts
- pipeline-cli/src/telemetry/timings.ts
- pipeline-cli/src/cli/command-span.ts
- pipeline-cli/src/cli/lazy-imports.test.ts
- pipeline-cli/src/hierarchy/disk-report.ts
- pipeline-cli/src/types.ts
- pipeline-cli/src/__test-helpers/git-env.ts
- orchestrator/src/logger.ts
- orchestrator/src/structured-logger.ts
- orchestrator/src/logger-file.test.ts
- control-service/src/server.ts
- control-service/src/main.ts
- control-service/src/log.test.ts
- control-service/src/no-writes.test.ts
- control-service/package.json
- pnpm-lock.yaml
- vitest.git-env.setup.mjs
- conformance/parity/scope.json
- docs/troubleshooting.md

## Design decisions

Build, test, lint and format were run after rebasing onto origin/main. The one conflict, in control-service/src/server.ts with AISDLC-1690, was mechanical: both the heartbeat clearInterval and the shutdown log line are kept. The pre-push patch coverage gate passed at 98.56%. AI_SDLC_LOG_DIR (a folder, or off) is a new variable so tests can redirect the log. Redaction matches credential shapes and keeps only the first line of a message, so other free text on that line is written. Each cli-* command now records one line at exit, which runs two short git calls to work out the project. The task file has an uncommitted status change to In Progress that was already there when I started; I left it for the orchestrator. During verification, test-spawned cli-dor-check runs wrote to the real ~/.ai-sdlc/logs; I fixed the test helper and removed those test records. One record from a real `pnpm knowledge:check` run remains there.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
