---
id: AISDLC-1540
title: "Dependabot Go PRs pass Test Go SDK without a human go mod tidy of sdk-go/operator"
status: In Progress
priority: medium
labels:
  - ci
  - dependencies
dependencies: []
references:
  - .github/workflows/ai-sdlc-gate.yml
  - .github/dependabot.yml
  - sdk-go/operator/go.mod
---

## Description

Dependabot's grouped Go PR #3366 (otel 1.47.0 to 1.48.0) failed `Test Go SDK` on 2026-12-07: the `sdk-go` step passed, then the `sdk-go/operator` step (`.github/workflows/ai-sdlc-gate.yml`, job `test-go`) failed with `go: updates to go.mod needed; to update it: go mod tidy`. Dependabot changed only `sdk-go/go.mod` and `go.sum`, although `.github/dependabot.yml` lists both `/sdk-go` and `/sdk-go/operator` in the gomod entry (AISDLC-1289). `sdk-go/operator/go.mod` replaces `github.com/ai-sdlc-framework/ai-sdlc/sdk-go => ../`, so a version bump in `sdk-go` changes the operator's indirect requirements without Dependabot updating them. The planner fixed #3366 by hand (commit 657acb511: `go mod tidy` in `sdk-go/operator`, 3 lines). Every such bump repeats this.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: the operator module must build and test against the `sdk-go` in the same commit; a stale indirect version line in `operator/go.mod` adds nothing when the replace directive already pins the code. 2. Delete: prefer removing the need for the manual step over adding a bot that commits. 3. Simplify: pick the smallest of the options below that makes the PR green with no human commit. 4. Accelerate: a Dependabot Go PR goes green on its first run. 5. Automate: a workflow test pins the chosen behaviour.

Options for the developer to choose between (state the choice and why in the PR):
- A Go workspace (`sdk-go/go.work` with `.` and `./operator`) so the operator resolves `sdk-go`'s requirements in workspace mode, if that removes the error in CI and keeps `go mod verify` meaningful.
- A CI step that runs `go mod tidy -diff` in `sdk-go/operator` and fails with a clear message, plus a Dependabot-only path that applies the tidy. Pull-request runs from Dependabot get a read-only token, so any step that pushes needs a reviewed design; a `pull_request_target` step that checks out PR code is not acceptable.
- Any other approach with the same outcome.

## Acceptance Criteria

<!-- AC:BEGIN -->
- [ ] #1 A Dependabot gomod PR that bumps a module used by both `sdk-go` and `sdk-go/operator` passes `Test Go SDK` with no human commit (shown on a real or replayed bump, e.g. reverting 657acb511 on a scratch branch).
- [ ] #2 A real drift in `sdk-go/operator/go.mod` on a non-Dependabot PR still fails CI with a message naming the fix.
- [ ] #3 No workflow step checks out PR code under `pull_request_target` or pushes with a write token from an untrusted run.
- [ ] #4 The workflow test under `.github/workflows/__tests__/` pins the chosen behaviour.
<!-- AC:END -->

## Context

- `cli-context query "dependabot go modules"` returned no knowledge entries on 2026-12-08.
- AISDLC-1289 (Dependabot keeps both Go modules moving with one grouped PR); PR #3366; fix commit 657acb511.
