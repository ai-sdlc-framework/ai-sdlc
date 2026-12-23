---
id: AISDLC-1691
title: "feat: one shared log file per component with age and size limits"
status: In Progress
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

- [ ] #1 The orchestrator, pipeline-cli and the control service each write records in the RFC-0071 shape to their own daily file. Console output is unchanged.
- [ ] #2 `project` comes from `repoIdFor` and is omitted when no repository is known. A test shows the same value from a worktree and from the main checkout.
- [ ] #3 Files older than 14 days are deleted, and the oldest files are deleted while the folder is over 500 MB. A writer stops at 100 MB per file and records once that it stopped.
- [ ] #4 `attrs` passes an allowlist: no secret, token or prompt text is written. A test proves it with a token-shaped value.
- [ ] #5 A failed write never throws into the caller and never changes an exit code.
- [ ] #6 `AI_SDLC_LOG_LEVEL` sets the level; the default is `info`.
- [ ] #7 The disk report shows the log folder with its own limit.
- [ ] #8 Tests write to a temporary folder, never to the real home folder.
