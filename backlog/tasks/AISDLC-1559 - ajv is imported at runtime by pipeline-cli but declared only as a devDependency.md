---
id: AISDLC-1559
title: 'ajv is imported at runtime by pipeline-cli but declared only as a devDependency'
status: In Progress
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

- [ ] #1 `ajv` is under `dependencies` in `pipeline-cli/package.json` and no longer under `devDependencies`; the lockfile is regenerated.
- [ ] #2 A check run in CI fails on a non-test source file of `pipeline-cli` that imports a package missing from its runtime dependency fields; a test feeds it a fixture with such an import and one without.
- [ ] #3 The check passes on `main` after the fix; any other undeclared import it finds in `pipeline-cli` is fixed in the same PR and named in the PR body.
- [ ] #4 A packed tarball of `pipeline-cli` installed with `--omit=dev` in a temporary directory can import the module that validates a workflow (smoke test or a scripted check whose output is in the PR body).

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), none; found during the survey for the RFC-0066 tasks.
- **Decisions.** None. A fix of a packaging defect; class (a).
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
