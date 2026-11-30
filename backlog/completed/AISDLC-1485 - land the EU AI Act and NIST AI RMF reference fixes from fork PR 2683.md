---
id: AISDLC-1485
title: "Land the EU AI Act and NIST AI RMF reference fixes from fork PR #2683"
status: Done
priority: high
labels:
  - compliance
  - contributor
  - bug
dependencies: []
references:
  - reference/src/compliance/mappings.ts
  - sdk-go/compliance/mappings.go
  - sdk-python/src/ai_sdlc/compliance/mappings.py
  - conformance/parity/manifest.json
---

## Description

Fork PR #2683 (author Tausif Ahmed) corrects four regulatory references in the control mappings of the TypeScript reference, the Go SDK and the Python SDK:

- EU AI Act: AI regulatory sandboxes are Article 57, not Article 54. Post-market monitoring is Article 72, not Article 61.
- NIST AI RMF (AI 100-1): roles and responsibilities is GOVERN 2.1, not GOVERN 1.3. MANAGE 2.2 becomes MAP 3.5.

The planner rebased it onto main as one commit, `ad83d5e9bbd5f2d5585ede36311e9b0d7ffe6715`, authored by the contributor. That commit also regenerates `conformance/parity/manifest.json`, which AISDLC-1394 added after the PR was opened. Without the regenerated manifest, the parity check fails.

The fork PR cannot land. The untrusted-pr-gate only lets an untrusted contributor change `.ts`, `.tsx`, `.js`, `.jsx` and `.md` files, and it rejects `conformance/parity/manifest.json` (run 46461716375). Removing that file breaks the parity check. The PR also has no issue link and no review verdict. The operator ruled on 2026-11-30 to land the change from a branch in this repo and then close #2683 with a reference to the landed PR.

**Five-step review (requirements first).**
1. Question: the requirement is "the four corrected references reach main with the contributor credited". Do not loosen the untrusted-pr-gate.
2. Delete: no new code. Take the contributor's commit as is.
3. Simplify: `git fetch origin pull/2683/head` and `git cherry-pick ad83d5e9bbd5f2d5585ede36311e9b0d7ffe6715` onto the task branch. Keep Tausif Ahmed as the commit author and add a `Co-Authored-By` trailer for the agent. If main has moved and the cherry-pick conflicts, keep main's content and re-apply only the four reference changes, then regenerate the parity manifest with the repo's parity script.
4. Accelerate: none.
5. Automate: the parity check and the compliance tests already enforce consistency across the SDKs.

## Acceptance Criteria
- [x] #1 The TypeScript, Go and Python mappings cite EU AI Act Article 57 (sandboxes) and Article 72 (post-market monitoring), and NIST AI RMF GOVERN 2.1 and MAP 3.5 in place of GOVERN 1.3 and MANAGE 2.2. No other mapping changes.
- [x] #2 `conformance/parity/manifest.json` matches the SDK sources, and the parity check and its tests pass.
- [x] #3 The commit carrying the change names Tausif Ahmed as author. The PR body says it supersedes #2683 and credits the contributor.
- [x] #4 The reference package tests, Go compliance tests and Python SDK tests pass, and `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Cherry-picked the contributor's commit ad83d5e9 from fork PR #2683 onto the task branch without changes. The commit corrects the EU AI Act references (Article 57 for sandboxes, Article 72 for post-market monitoring) and the NIST AI RMF references (GOVERN 2.1, MAP 3.5) in the TypeScript, Go and Python mappings, and regenerates the parity manifest. Tausif Ahmed is still the commit author. Opened draft PR #3229, which says it supersedes #2683 and credits the contributor.

## Changes

- conformance/parity/manifest.json
- reference/src/compliance/mappings.ts
- sdk-go/compliance/mappings.go
- sdk-python/src/ai_sdlc/compliance/mappings.py

## Design decisions

The cherry-pick applied cleanly with no conflicts, and the branch was even with origin/main when pushed. The commit keeps the agent Co-Authored-By trailer from the original rebase (Claude Opus 4.6). Also passing: pnpm parity:check ('manifest current'), scripts/check-parity.test.mjs (12 pass), go test ./compliance/... (ok), the Python SDK suite run with uv (642 passed, 4 skipped) and the reference vitest src/compliance (29 passed). No other occurrences of the old reference strings remain in reference/, sdk-go/, sdk-python/, conformance/, docs/ or spec/. The task file's claim edit in backlog/tasks/ is still uncommitted in the worktree; it came from the orchestrator and I left it alone. #2683 still needs to be closed with a reference to #3229 after this lands. Agents are not allowed to close PRs, so the operator or planner has to do it.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
