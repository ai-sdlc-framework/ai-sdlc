---
id: AISDLC-1976
title: 'fix(trust): register the replacement operator and release signing keys'
status: To Do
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

- [ ] #1 `loadTrustedReviewers` in `scripts/verify-mcp-tarball.mjs` returns four entries for the file: the two old ones unchanged and the two new ones with the keys above.
- [ ] #2 `scripts/verify-mcp-tarball.mjs` still reports the 0.59.0 envelope as valid.
- [ ] #3 The existing trusted-reviewers tests pass.
- [ ] #4 No private key material is in the diff, the PR text or the run notes.

## Context

- `docs/operations/mcp-server-signing.md`, "Key rotation": add the new key next to the old one, remove the old one after one full release cycle.
- AISDLC-1206 registered the current release key.
- DEC-0378 (class c, credentials): the operator performs credential changes; this task only registers public halves.
