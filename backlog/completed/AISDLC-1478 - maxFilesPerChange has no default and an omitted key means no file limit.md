---
id: AISDLC-1478
title: "maxFilesPerChange has no default: an omitted key means no file limit, and prompts state its real severity"
status: Done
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
- [x] #1 With `maxFilesPerChange` omitted: `resolveConstraints` returns no file limit, `validateAgentOutput` records no `max-files` violation for any file count, no runner prompt (claude-code, claude-code-sdk, generic-llm) mentions a file limit, and the session-start frame has no "files per change" clause. No `15` default remains in orchestrator, plugin hooks or the init scaffold.
- [x] #2 With `maxFilesPerChange: N` set: the check still records a `warning`, and every prompt and the frame describe it as a warning-level guideline, never "enforced" or "rejected".
- [x] #3 `cli-init` / `/ai-sdlc:setup` scaffold an agent-role without `maxFilesPerChange`; re-running init on an existing repo does not add it back.
- [x] #4 Tests (Vitest for orchestrator/pipeline-cli, `node --test` for the hook) cover #1-#3; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Removed the default file limit of 15. When spec.constraints.maxFilesPerChange is omitted there is now no file limit in resolveConstraints, validateAgentOutput, the runner prompts, the session-start frame or the init scaffold. When the key is set, the max-files check records a warning that no longer fails validation. The claude-code, claude-code-sdk and generic-llm prompts and the session-start frame now call it a guideline that is not enforced, and it is no longer under the 'Constraints (enforced ...)' heading.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/defaults.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/index.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/shared.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/validate-agent-output.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/runners/types.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/runners/claude-code.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/runners/claude-code-sdk.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/runners/generic-llm.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/shared.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/validate-agent-output.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/execute.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/e2e.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/runners/claude-code.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/runners/claude-code-sdk.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/runners/generic-llm.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/orchestrator/src/cli/commands/init-manifest-identity.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/ai-sdlc-plugin/hooks/session-start.js
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/ai-sdlc-plugin/hooks/session-start.test.mjs
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/pipeline-cli/src/config-manifest/manifest.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/pipeline-cli/src/config-manifest/manifest.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/dogfood/src/orchestrator/builders.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/dogfood/src/orchestrator/builders.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1478/backlog/tasks/AISDLC-1478 - maxFilesPerChange has no default and an omitted key means no file limit.md

## Design decisions

This is a resumed round, so I committed only: no rebase, push or new PR. The operator's .ai-sdlc/agent-role.yaml commit is kept unchanged and was not touched. The task said the orchestrator check only warns, but on main that was not true. validateAgentOutput set passed to violations.length === 0, so a max-files result with severity 'warning' still failed validation, and validateAndAuditOutput threw and blocked the PR. Per AC #2, a prompt saying 'not enforced' had to be true, so I changed only the max-files rule: passed now ignores max-files results. The warning still goes into the result, is logged, and is added to the 'allowed' audit record as details.warnings. max-lines also has severity 'warning' and still blocks; I left it unchanged because it is out of scope, and reviewers may want a separate task for it. Other changes: DEFAULT_MAX_FILES_PER_CHANGE is removed from the @ai-sdlc/orchestrator public exports. dogfood/src/orchestrator/builders.ts imported it and now builds its agent role without the key. Two tests that read this repo's own .ai-sdlc config and expected a reject at 15 files (execute.test.ts, e2e.test.ts) now check that no limit applies. init skips an agent-role.yaml that already exists, so re-running init never adds the key back; a new manifest test covers this. The full test run passed except one e2e test, which I then fixed and re-ran on its own (pass). The orchestrator re-runs the full suite. The untracked .ai-sdlc/reviews/aisdlc-1478.jsonl is a runtime file and was not committed.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: max-lines warning still blocks validation; out of scope, left for the operator or planner to decide
