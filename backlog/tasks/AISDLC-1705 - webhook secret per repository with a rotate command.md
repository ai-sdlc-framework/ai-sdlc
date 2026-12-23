---
id: AISDLC-1705
title: "feat(hierarchy): each repository has its own webhook secret, with a rotate command"
status: To Do
priority: high
labels:
  - security
  - hierarchy
  - webhook
dependencies: []
references:
  - pipeline-cli/src/hierarchy/webhook.ts
  - pipeline-cli/src/hierarchy/webhook-forwarder.ts
  - pipeline-cli/src/hierarchy/webhook-repair.ts
  - pipeline-cli/src/hierarchy/webhook-health.ts
  - pipeline-cli/src/hierarchy/up.ts
  - pipeline-cli/src/hierarchy/restart.ts
  - docs/operations/cli-hierarchy.md
---

## Description

The webhook receiver and its forwarder read their secret only from `AI_SDLC_WEBHOOK_SECRET`. A host that runs several projects exports it once in the shell profile, so every project shares one secret, and one exposure affects all of them.

It also cannot be replaced safely. Each long-running process (dispatch session, watchdog, receiver) keeps the value it started with. After a manual change, `agentFileShape` in `webhook-repair.ts` compares the agent file with the old value, calls it outdated and writes the old value back; or the receiver and forwarder disagree and every delivery is a 401.

The receiver binds to `127.0.0.1`, so a leaked secret lets a process on the same host forge a delivery; it is not reachable from the network.

## Context

- `cli-context query "webhook secret"` returned no entry on 2026-12-23.
- Receiver: RFC-0054, AISDLC-880. Forwarder agent: AISDLC-1207. Port and label per project: AISDLC-1254, AISDLC-1256. Repair: AISDLC-1516, AISDLC-1660.

**Five-step review (requirements first).** 1. Requirement questioned: a signed delivery needs a secret both ends share; nothing needs it to be shared between projects or typed by a person. 2. Delete: for the `gh-forward` feed, the need to export a variable at all. 3. Simplify: one function resolves the secret, and every reader calls it. 4. Accelerate: one command replaces a secret. 5. Automate: the first `webhook up` creates it.

**Fix.** Keep one secret file per repository outside any checkout, `~/.config/ai-sdlc/webhook-secrets/<owner>--<repo>` (directory 0700, file 0600). For the `gh-forward` feed the file wins over the variable, and it is read at the moment of use, not at process start. The variable stays the source for the `tunnel` feed, whose hook the operator configures.

## Acceptance Criteria

- [ ] #1 One function resolves the secret; no other non-test code in `pipeline-cli/src` reads `AI_SDLC_WEBHOOK_SECRET` directly.
- [ ] #2 With the `gh-forward` feed, `webhook up` creates a random 32-byte secret file for the repository when none exists; two repositories on one host get different secrets.
- [ ] #3 With that feed the file wins over the variable, so a process started with an old variable neither writes the old value back nor reports the agent file as outdated. A test covers this case through the repair.
- [ ] #4 `cli-hierarchy webhook rotate-secret` writes a new secret, restarts this repository's receiver and forwarder, and exits 0 only after a signed delivery is accepted; on failure it restores the previous secret and exits non-zero.
- [ ] #5 The secret file is refused with a clear message when it is a symbolic link or can be read by group or others.
- [ ] #6 `up`, `restart`, `status`, `doctor` and repair work with no variable set when the file exists. The `tunnel` feed and a host with only the variable behave as today.
- [ ] #7 No command, log line, error or status output prints a secret; tests cover the redaction for a secret that comes from the file.
- [ ] #8 `docs/operations/cli-hierarchy.md` and `docs/operations/doctor.md` describe the file, the order of sources, the rotate command, and that `gh webhook forward` still receives the value as a process argument.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
