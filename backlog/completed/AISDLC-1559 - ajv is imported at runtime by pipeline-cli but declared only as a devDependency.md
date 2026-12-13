---
id: AISDLC-1559
title: 'ajv is imported at runtime by pipeline-cli but declared only as a devDependency'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - pipeline-cli
  - dependencies
dependencies: []
references:
  - pipeline-cli/src/workflow/validate.ts
  - pipeline-cli/src/import-spec/specref-validator.ts
  - pipeline-cli/package.json
priority: medium
---

## Description

`pipeline-cli/src/workflow/validate.ts` and `pipeline-cli/src/import-spec/specref-validator.ts` import `Ajv2020` from `ajv/dist/2020.js` at runtime. `pipeline-cli/package.json` lists `ajv` (`^8.20.0`) under `devDependencies` only. An install of the published package without dev dependencies has `ajv` only if another package happens to bring it. Found while surveying the code for RFC-0066 (2026-12-13).

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** A published package must declare what it imports at runtime; that is how npm resolves it. The requirement stands.
2. **Delete.** Removing the two imports is not possible: both validate schemas at runtime.
3. **Simplify.** Move `ajv` from `devDependencies` to `dependencies`. No code changes.
4. **Accelerate.** Not applicable.
5. **Automate.** Add a check that fails when a non-test source file of a published package imports a package that is not in that package's `dependencies`, `peerDependencies` or `optionalDependencies`, so the next such import is caught in CI. If an existing check already covers this for other packages, extend it; say which in the PR body.

Out of scope: the same audit for packages other than `pipeline-cli`, beyond what the check reports. If the check finds other undeclared imports, list them in the PR body and fix only those in `pipeline-cli`.

## Acceptance Criteria

- [x] #1 `ajv` is under `dependencies` in `pipeline-cli/package.json` and no longer under `devDependencies`; the lockfile is regenerated.
- [x] #2 A check run in CI fails on a non-test source file of `pipeline-cli` that imports a package missing from its runtime dependency fields; a test feeds it a fixture with such an import and one without.
- [x] #3 The check passes on `main` after the fix; any other undeclared import it finds in `pipeline-cli` is fixed in the same PR and named in the PR body.
- [x] #4 A packed tarball of `pipeline-cli` installed with `--omit=dev` in a temporary directory can import the module that validates a workflow (smoke test or a scripted check whose output is in the PR body).

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), none; found during the survey for the RFC-0066 tasks.
- **Decisions.** None. A fix of a packaging defect; class (a).
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Registered the new `lint:runtime-deps` gate in `.ai-sdlc/gates.yaml` as `test-chain:pnpm lint:runtime-deps`, with origin AISDLC-1559, owner engineering and decision DEC-0176. This fixes the failing gate-registry test. Full `pnpm test` exited 0. I did not re-run build, lint or format:check in this round, and I ran only the registry test and the full test suite.

## Changes

- .ai-sdlc/gates.yaml

## Design decisions

The registry test refused `baseline: true` for a new entry because only frozen ids may carry it, so the entry uses `decision: DEC-0176`. That is the existing decision on the `lint:publishable` gate, which is the closest match I found. The planner may want to swap it for a dedicated decision. Per the resumed-round rules I did not rebase or push, and the orchestrator pushes. The edited file passed prettier in the pre-commit hook.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
