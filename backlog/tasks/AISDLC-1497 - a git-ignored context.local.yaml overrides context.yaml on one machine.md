---
id: AISDLC-1497
title: "A git-ignored context.local.yaml overrides context.yaml on one machine"
status: In Progress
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
- [ ] #1 `loadKnowledgeConfig` merges `.ai-sdlc/context.local.yaml` over `.ai-sdlc/context.yaml` with the rule above: deep merge for mappings, local wins per key, arrays and scalars replaced whole. Unit tests cover a nested-key override, an array replacement, a local file alone (no committed file), and no local file.
- [ ] #2 An invalid merged config is refused with the same error as an invalid `context.yaml`, and the error names the override file.
- [ ] #3 `.gitignore` ignores `.ai-sdlc/context.local.yaml`. The committed `context.yaml` stays on `files`.
- [ ] #4 The config or status report says when the override is in effect.
- [ ] #5 `docs/operations/knowledge-store.md` documents the file name, the merge rule and the fail-closed behaviour. It says that adopters' tools (for example the enterprise knowledge client) must apply the same rule.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
