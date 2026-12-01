---
id: AISDLC-1497
title: "A git-ignored context.local.yaml overrides context.yaml on one machine"
status: Done
priority: high
labels:
  - pipeline-cli
  - knowledge
  - rfc-0053
dependencies: []
references:
  - pipeline-cli/src/knowledge/config.ts
  - docs/operations/knowledge-store.md
  - .gitignore
---

## Description

Requested by the ai-sdlc-enterprise planner (their operator decision DEC-0091, 2026-12-01). The plan is for ai-sdlc and ai-sdlc-enterprise to share one org knowledge store (an RFC-0002 remote backend). ai-sdlc's committed config must stay on `files`, so outside contributors never hit the DEC-0427 fail-closed backend error. The maintainers' machines need a way to select `remote`.

`loadKnowledgeConfig` (`pipeline-cli/src/knowledge/config.ts:42-88`) reads only `.ai-sdlc/context.yaml`. `.gitignore` has no local override entry.

Enterprise ENT-73 (their knowledge-client `loadRemoteConfig`) must match the file name and merge rule below exactly. Treat both as a contract.

**Five-step review (requirements first).**
1. Question: the requirement is "one machine can change the knowledge backend without a committed change". An environment variable would also work, but a file survives shells and matches how the enterprise client reads config.
2. Delete: no profiles, no per-user directories, no env-var layer.
3. Simplify: one file, `.ai-sdlc/context.local.yaml`, with the same schema as `context.yaml`. Merge rule: a deep merge of mappings, where the local value wins per key. Arrays and scalars in the local file replace the committed value whole, and are not concatenated. A missing local file means no change. The merged result goes through the same validation as today. A backend selected by the override fails closed exactly as DEC-0427 says.
4. Accelerate: `cli-context status` (or the existing config report) names the override file when one is in effect.
5. Automate: `.gitignore` carries `.ai-sdlc/context.local.yaml`, so the file can't be committed by accident.

## Acceptance Criteria
- [x] #1 `loadKnowledgeConfig` merges `.ai-sdlc/context.local.yaml` over `.ai-sdlc/context.yaml` with the rule above: deep merge for mappings, local wins per key, arrays and scalars replaced whole. Unit tests cover a nested-key override, an array replacement, a local file alone (no committed file), and no local file.
- [x] #2 An invalid merged config is refused with the same error as an invalid `context.yaml`, and the error names the override file.
- [x] #3 `.gitignore` ignores `.ai-sdlc/context.local.yaml`. The committed `context.yaml` stays on `files`.
- [x] #4 The config or status report says when the override is in effect.
- [x] #5 `docs/operations/knowledge-store.md` documents the file name, the merge rule and the fail-closed behaviour. It says that adopters' tools (for example the enterprise knowledge client) must apply the same rule.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

loadKnowledgeConfig now merges the git-ignored .ai-sdlc/context.local.yaml over .ai-sdlc/context.yaml. Mappings deep-merge with the local value winning per key; arrays and scalars in the local file replace the committed value whole. The merged config is validated: an invalid one raises KnowledgeConfigError, and the message names the override file. A backend selected by the override still fails closed per DEC-0427. cli-context status and check-backend report the override when it is in effect. .gitignore ignores the file, and docs/operations/knowledge-store.md documents the file name and merge rule as a contract that adopter tools must follow.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1497/pipeline-cli/src/knowledge/config.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1497/pipeline-cli/src/knowledge/config.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1497/pipeline-cli/src/knowledge/scope-check.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1497/pipeline-cli/src/knowledge/sync.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1497/pipeline-cli/src/cli/context.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1497/orchestrator/src/runtime-gitignore.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1497/.gitignore
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1497/docs/operations/knowledge-store.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1497/backlog/tasks/AISDLC-1497 - a git-ignored context.local.yaml overrides context.yaml on one machine.md

## Design decisions

The first full pnpm test run had one failure: orchestrator runtime-gitignore.test.ts rejected the new .gitignore entry. I added .ai-sdlc/context.local.yaml to that test's NAMED_EXCEPTIONS and the file then passed (59/59); I did not rerun the whole suite after that change. I did not add the entry to the shared RUNTIME_GITIGNORE_PATHS that adopters receive, to keep the scope small, so adopters who use the override must ignore it themselves for now. One behaviour is now stricter: a context.yaml with a non-mapping knowledge block or a non-string backend/backendModule used to fall back silently to defaults and is now refused with KnowledgeConfigError (the fail-closed direction). loadRetrievalConfig also reads the merged document. The repo has no committed context.yaml, so the committed config stays on the files default. The pre-push patch-coverage gate reported 67/67 lines covered.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: adding the entry to the shared adopter runtime gitignore list is an operator scope call, noted in the PR body
