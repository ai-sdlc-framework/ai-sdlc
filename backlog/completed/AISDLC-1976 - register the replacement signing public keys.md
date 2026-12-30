---
id: AISDLC-1976
title: 'fix(trust): register the replacement operator and release signing keys'
status: Done
assignee: []
created_date: '2026-12-30'
labels:
  - security
  - release
priority: high
dependencies: []
references:
  - .ai-sdlc/trusted-reviewers.yaml
  - docs/operations/mcp-server-signing.md
  - scripts/verify-mcp-tarball.mjs
dispatchable: true
---

## Description

**Problem.** The operator replaced both signing keys on 2026-12-30. The `AISDLC_SIGNING_KEY` secret already holds the new release key, but `.ai-sdlc/trusted-reviewers.yaml` on main lists only the old public keys. The next release would be signed with a key that no installed copy trusts, so this must land before the next release.

The change is already on PR #4511 (one commit, only `.ai-sdlc/trusted-reviewers.yaml`). This task gives that PR its review and lands it. The operator approved the key replacement and this registration in chat on 2026-12-30.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the verifier needs a public key for every key that signs, so the new entries are required. 2. Deleted: nothing yet; the old entries must stay until one release is signed with the new key. 3. Simplified: two entries in the existing format, no code change. 4. Accelerated: nothing to speed up. 5. Automated last: no automation is added.

- Append the two entries below to `reviewers:` in `.ai-sdlc/trusted-reviewers.yaml` and keep both old entries. This task names that file and this change; no other `.ai-sdlc` file changes.
- Operator entry: identity `dominique@reliablegenius.io`, machine `doms-macbook-2026-12`, key `MCowBQYDK2VwAyEAcRXlFrmm0lrAETgyG6GYu/PDZ55ZDecnC+GXrUN9CWk=`.
- Release entry: identity `release-bot@ai-sdlc.io`, machine `ci-runner-2026-12`, key `MCowBQYDK2VwAyEA3eELvkzo+gg9/Sb7Ojus5mtaiBcq4oOM0LsLXHwWg4U=`.
- Never read, print or copy a file from `~/.ai-sdlc`. The public halves above are all that is needed.

## Acceptance Criteria

- [x] #1 `loadTrustedReviewers` in `scripts/verify-mcp-tarball.mjs` returns four entries for the file: the two old ones unchanged and the two new ones with the keys above.
- [x] #2 `scripts/verify-mcp-tarball.mjs` still reports the 0.59.0 envelope as valid.
- [x] #3 The existing trusted-reviewers tests pass.
- [x] #4 No private key material is in the diff, the PR text or the run notes.

## Context

- `docs/operations/mcp-server-signing.md`, "Key rotation": add the new key next to the old one, remove the old one after one full release cycle.
- AISDLC-1206 registered the current release key.
- DEC-0378 (class c, credentials): the operator performs credential changes; this task only registers public halves.

## Final Summary

## Summary

No new commit was needed: the existing commit 93807fd96 on PR #4511 already registers the two replacement public keys in `.ai-sdlc/trusted-reviewers.yaml`, and it meets the acceptance criteria.

## Changes

- .ai-sdlc/trusted-reviewers.yaml

## Design decisions

AC1: `loadTrustedReviewers` returns four ed25519 entries: the two old ones, which the diff does not touch, and the new `doms-macbook-2026-12` and `ci-runner-2026-12` entries, matching the PR's keys. AC2: the 0.59.0 envelope verifies as valid against the tarball downloaded from npm (signer: release-bot@ai-sdlc.io). AC3: `trusted-reviewers-check`, `trust-classifier` and DoR `bypass` tests (58), orchestrator `attestations` tests (184) and `sign-mcp-tarball` tests (31) all pass; `pnpm build` and `cli-verify` exit 0. AC4: the diff adds only public keys, and the PR text and these notes contain no private key material.

For the orchestrator: I did not rebase or push. The worktree has an untracked `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1976/backlog/tasks/AISDLC-1976 - register the replacement signing public keys.md`, which I left alone and did not commit. The task was filed on main by #4512, after this branch's base, so that untracked copy may block a later rebase onto main. The task file has not been moved to `backlog/completed/` on this branch.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4341 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
