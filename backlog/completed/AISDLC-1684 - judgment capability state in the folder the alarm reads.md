---
id: AISDLC-1684
title: 'fix(pipeline-cli): write judgment state to the artifacts folder the liveness alarm reads, and stop requiring seven capabilities that do not run'
status: Done
assignee: []
created_date: '2026-12-22'
labels:
  - fix
  - pipeline-cli
  - judgment
priority: medium
dependencies: []
assumes:
  - RFC-0049
references:
  - pipeline-cli/src/judgment/context.ts
  - pipeline-cli/src/judgment/judgment.test.ts
  - pipeline-cli/src/routing/artifacts-dir.ts
  - pipeline-cli/src/orchestrator/capability-liveness.ts
  - .ai-sdlc/capabilities.yaml
  - docs/operations/capability-liveness.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: `dor.stage-b` should be alarmed only when it does not run; it runs, but its state is written where the alarm does not look. Seven other entries are not required (their DECs). 2. Delete: the seven entries. 3. Simplify: use the existing `resolveArtifactsDir(resolveProjectRoot(dir))` (`routing/artifacts-dir.ts`). 4. Accelerate: the false alarm stops. 5. Automate: a worktree test.

**Precondition:** the DEC-0525 answer `wire-capability` is recorded on `main`. If it is not, stop and return `prUrl: null` naming DEC-0525. The same holds for `drop-requirement` on DEC-0447, DEC-0448, DEC-0449, DEC-0450, DEC-0451, DEC-0453 and DEC-0454.

**Cause.** `resolveJudgmentArtifactsDir` (`judgment/context.ts` lines 49-55) falls back to `<cwd>/artifacts`. The alarm reads `resolveArtifactsDir(repoRoot)` (`cli/hierarchy.ts` line 1933), which is `<project root>/.ai-sdlc/artifacts`. On 2026-12-22 `./artifacts/_capabilities/state.json` held `dor.stage-b` (718 shadow, 612 degraded, last shadow that day) and `.ai-sdlc/artifacts/_capabilities/state.json` did not. `dor/composite.ts` line 152, `decisions/stage-b.ts` line 525, `estimation/stage-a.ts` line 128 and `estimation/stage-b.ts` line 322 use the same function.

**Change.** Fallback order: explicit, `$ARTIFACTS_DIR`, then `<main project root of workDir or cwd>/.ai-sdlc/artifacts`; a worktree run resolves the main checkout. `buildJudgmentContext` passes its `workDir`.

**Governance config (named change).** In `.ai-sdlc/capabilities.yaml`, remove exactly these seven entries from `spec.required`: `classifier.capture-triage`, `classifier.capture-severity`, `classifier.pr-comment-is-capture`, `classifier.dor-answer-is-new-concern`, `decisions.stage-c-recommendation`, `decisions.stage-b-signals`, `estimation.class-assignment`. `dor.stage-b` stays.

**Expected result.** `dor.stage-b` reports `shadow`, not `live`, while `judgment-config.yaml` keeps the judgment in shadow; doctor then warns instead of failing. Promotion is not part of this task. Old state under `./artifacts` is not migrated.

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "capability liveness artifacts directory"` returned no results on 2026-12-22.
- DEC-0525, DEC-0447 to DEC-0451, DEC-0453, DEC-0454; RFC-0049 section 9; AISDLC-1442 (the alarm on the tick).

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 With no `artifactsDir` and no `ARTIFACTS_DIR`, a judgment run from a worktree records its capability state under the main checkout's `.ai-sdlc/artifacts` (test with a real worktree; it fails before the fix); explicit and env values still win.
- [x] #2 The DoR, decision and estimation callers named above record to the same folder (test or shared-function coverage); `judgment.test.ts` line 135 is updated.
- [x] #3 No test writes capability or judgment state into the real project's `.ai-sdlc/artifacts` (tests pass an explicit directory or `ARTIFACTS_DIR`).
- [x] #4 `.ai-sdlc/capabilities.yaml` `spec.required` holds only `dor.stage-b`.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->

## Final Summary

## Summary

Judgment and capability state now defaults to the main checkout's `.ai-sdlc/artifacts`, including from a worktree, and `spec.required` holds only `dor.stage-b`. The draft PR is open.

## Changes

- .ai-sdlc/capabilities.yaml
- pipeline-cli/src/judgment/context.ts
- pipeline-cli/src/judgment/context.artifacts-dir.test.ts
- pipeline-cli/src/judgment/judgment.test.ts
- pipeline-cli/src/__test-helpers/temp-artifacts-dir.ts
- orchestrator/src/cli/commands/init-capabilities-template.test.ts
- pipeline-cli/src/cli/decisions.test.ts
- pipeline-cli/src/cli/orchestrator.test.ts
- pipeline-cli/src/decisions/baseline-gating.test.ts
- pipeline-cli/src/decisions/judged.test.ts
- pipeline-cli/src/decisions/stage-b.test.ts
- pipeline-cli/src/decisions/stage-c.test.ts
- pipeline-cli/src/dor/composite.test.ts
- pipeline-cli/src/dor/stage-b-judgment.test.ts
- pipeline-cli/src/dor/stage-b-pass-matrix.test.ts
- pipeline-cli/src/estimation/stage-b.test.ts

## Design decisions

ACTION NEEDED: my diagnostic test runs wrote test data into the real /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_capabilities/state.json. The entries `dor.stage-b`, `estimation.stage-b` and `decisions.stage-b-signals` there (from 2026-12-22 21:30Z) are not real observations, and `dor.stage-b` can falsely read as live. I did not edit the file because it is outside my worktree. To remove only those three keys: `f=/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_capabilities/state.json; jq 'del(.capabilities["dor.stage-b","estimation.stage-b","decisions.stage-b-signals"])' "$f" > "$f.tmp" && mv "$f.tmp" "$f"`. The final full test run and the pre-push run left those entries unchanged.

The precondition was met: DEC-0525 is answered `wire-capability`, and the seven other decisions are answered `drop-requirement`, all on origin/main. The full verification ran before a rebase that picked up one new main commit (#3868, a desktop-app CI change). The task file's status change to In Progress was already in the worktree and is left uncommitted.

After merge, `dor.stage-b` should report `shadow` while the judgment is in shadow mode, so doctor warns instead of failing. Old state under `./artifacts` is not migrated.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
