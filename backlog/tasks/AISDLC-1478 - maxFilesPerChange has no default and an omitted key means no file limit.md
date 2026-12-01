---
id: AISDLC-1478
title: "maxFilesPerChange has no default: an omitted key means no file limit, and prompts state its real severity"
status: In Progress
priority: medium
labels:
  - orchestrator
  - plugin
  - pipeline-cli
  - bug
dependencies: []
references:
  - orchestrator/src/defaults.ts
  - orchestrator/src/shared.ts
  - orchestrator/src/validate-agent-output.ts
  - orchestrator/src/runners/claude-code.ts
  - orchestrator/src/runners/claude-code-sdk.ts
  - orchestrator/src/runners/generic-llm.ts
  - ai-sdlc-plugin/hooks/session-start.js
  - pipeline-cli/src/config-manifest/manifest.ts
  - spec/schemas/agent-role.schema.json
---

## Description

Operator ruling (2026-11-29, planner session): option A. Remove the file-count default; an omitted `spec.constraints.maxFilesPerChange` means no limit everywhere. Reported by the ai-sdlc-enterprise planner (plugin 0.47.0); their operator set 1000 as a workaround.

Confirmed on main:
- Nobody chose 15. It came in with the first dogfood commit (73bbe4b46, 2026-02-08); no decision record, RFC or task covers it. `spec/spec.md` marks the field MAY and its own example uses 20.
- The default lives in three places with no shared source: `DEFAULT_MAX_FILES_PER_CHANGE = 15` (`orchestrator/src/defaults.ts:70`) plus `?? 15` (`orchestrator/src/shared.ts:270`); `|| '15'` (`ai-sdlc-plugin/hooks/session-start.js:301`); and `maxFilesPerChange: 15` written by init (`pipeline-cli/src/config-manifest/manifest.ts:273`) without asking.
- `/ai-sdlc execute` (pipeline-cli) never reads the key. Only the orchestrator checks it, as a warning (`validate-agent-output.ts:77-81`, severity `warning`). Yet `runners/claude-code.ts:148` heads it "Constraints (enforced — violations will be automatically rejected)", and the session-start frame shows "Limits: max 15 files per change". Planners split tasks to fit a cap nothing enforces (enterprise ENT-55 into ENT-55 + ENT-55.1).
- The schema has `minimum: 1`, so there is no explicit off value; omitting the key is the off switch after this fix.

Authority: no record on main sets 15 and the check only warns, so removing the default loosens no recorded control (CLAUDE.md decision authority); operator ruled A.

**Five-step review (requirements first).**
1. Question: the requirement is "an operator who sets a file limit gets a warning when a change exceeds it". A limit nobody set is not a requirement.
2. Delete: `DEFAULT_MAX_FILES_PER_CHANGE`, the `?? 15` and `|| '15'` fallbacks, and the `maxFilesPerChange: 15` line from the init scaffold. This repo's own `.ai-sdlc/agent-role.yaml` line is in blockedPaths (`.ai-sdlc/**`), so the operator removes it after this lands; the developer does not touch it.
3. Simplify: `maxFilesPerChange` becomes optional (`number | undefined`) through `resolveConstraints` and `validateAgentOutput`; undefined skips the `max-files` check and omits the prompt line. Where it is set, prompts and the session-start frame call it a warning-level guideline, not enforced, and the "Constraints (enforced …)" heading no longer covers it (blocked paths, which are enforced, keep their wording). The session-start frame omits the file clause when the key is absent.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [ ] #1 With `maxFilesPerChange` omitted: `resolveConstraints` returns no file limit, `validateAgentOutput` records no `max-files` violation for any file count, no runner prompt (claude-code, claude-code-sdk, generic-llm) mentions a file limit, and the session-start frame has no "files per change" clause. No `15` default remains in orchestrator, plugin hooks or the init scaffold.
- [ ] #2 With `maxFilesPerChange: N` set: the check still records a `warning`, and every prompt and the frame describe it as a warning-level guideline, never "enforced" or "rejected".
- [ ] #3 `cli-init` / `/ai-sdlc:setup` scaffold an agent-role without `maxFilesPerChange`; re-running init on an existing repo does not add it back.
- [ ] #4 Tests (Vitest for orchestrator/pipeline-cli, `node --test` for the hook) cover #1-#3; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
