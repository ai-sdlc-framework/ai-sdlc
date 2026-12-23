---
id: AISDLC-1705
title: "feat(hierarchy): each repository has its own webhook secret, with a rotate command"
status: Done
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

- [x] #1 One function resolves the secret; no other non-test code in `pipeline-cli/src` reads `AI_SDLC_WEBHOOK_SECRET` directly.
- [x] #2 With the `gh-forward` feed, `webhook up` creates a random 32-byte secret file for the repository when none exists; two repositories on one host get different secrets.
- [x] #3 With that feed the file wins over the variable, so a process started with an old variable neither writes the old value back nor reports the agent file as outdated. A test covers this case through the repair.
- [x] #4 `cli-hierarchy webhook rotate-secret` writes a new secret, restarts this repository's receiver and forwarder, and exits 0 only after a signed delivery is accepted; on failure it restores the previous secret and exits non-zero.
- [x] #5 The secret file is refused with a clear message when it is a symbolic link or can be read by group or others.
- [x] #6 `up`, `restart`, `status`, `doctor` and repair work with no variable set when the file exists. The `tunnel` feed and a host with only the variable behave as today.
- [x] #7 No command, log line, error or status output prints a secret; tests cover the redaction for a secret that comes from the file.
- [x] #8 `docs/operations/cli-hierarchy.md` and `docs/operations/doctor.md` describe the file, the order of sources, the rotate command, and that `gh webhook forward` still receives the value as a process argument.
- [x] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Each repository now gets its own webhook secret file when `webhook up` uses the supervised `gh-forward` feed, and `cli-hierarchy webhook rotate-secret` replaces it, restoring the previous secret if no signed delivery is accepted. Draft PR #3934 is open.

## Changes

- docs/operations/cli-hierarchy.md
- docs/operations/doctor.md
- orchestrator/src/cli/commands/doctor-checks.test.ts
- orchestrator/src/cli/commands/doctor-checks.ts
- orchestrator/src/cli/commands/setup.ts
- pipeline-cli/package.json
- pipeline-cli/src/cli/hierarchy.test.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/dispatch/webhook-receiver.test.ts
- pipeline-cli/src/dispatch/webhook-receiver.ts
- pipeline-cli/src/hierarchy/index.ts
- pipeline-cli/src/hierarchy/restart.ts
- pipeline-cli/src/hierarchy/status.ts
- pipeline-cli/src/hierarchy/up.ts
- pipeline-cli/src/hierarchy/watchdog-restarts.ts
- pipeline-cli/src/hierarchy/webhook-forwarder.ts
- pipeline-cli/src/hierarchy/webhook-health.ts
- pipeline-cli/src/hierarchy/webhook-repair.test.ts
- pipeline-cli/src/hierarchy/webhook-repair.ts
- pipeline-cli/src/hierarchy/webhook-rotate.test.ts
- pipeline-cli/src/hierarchy/webhook-rotate.ts
- pipeline-cli/src/hierarchy/webhook-secret.test.ts
- pipeline-cli/src/hierarchy/webhook-secret.ts
- pipeline-cli/src/hierarchy/webhook.test.ts
- pipeline-cli/src/hierarchy/webhook.ts

## Design decisions

Worktree: /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1705. The full `pnpm test` run came before a last one-line lint fix in webhook-rotate.test.ts; after that fix I re-ran lint, format:check and the webhook tests, and all passed. The pre-push patch coverage gate passed at 298/298 lines. The pre-push log also showed the code, test and security reviewer model calls failing with 'network error - proxy unreachable'; the push still succeeded.

For reviewers: (1) `rotate-secret` is tested only against stubs; the GitHub ping through a live `gh webhook forward` has not been exercised, so AC4 is worth one manual run on macOS. (2) The secret file is in `~/.ai-sdlc/webhook-secrets/`, not the board directory, so it cannot be committed. (3) The first `webhook up` on an existing variable-based gh-forward setup creates the file and restarts the running receiver and forwarder. (4) A hand-started forwarder (`--feed-pid`) gets no new file, but an existing file still wins over the variable. (5) If there was no previous secret at all, a failed rotation keeps the new one. (6) doctor and setup in the orchestrator now read the file through a new `@ai-sdlc/pipeline-cli/webhook-secret` export.

The backlog task file has an uncommitted `To Do` to `In Progress` status change that was already in the worktree when I started. I did not commit it, so the move to `backlog/completed/` is still to be done.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
