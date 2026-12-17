---
id: AISDLC-1660
title: "fix(hierarchy): webhook self-repair pings the forwarder's hook before judging it stale, and reports what it really did"
status: Done
assignee: []
created_date: '2026-12-17'
labels:
  - hierarchy
  - webhook
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/webhook-forwarder.ts
  - pipeline-cli/src/hierarchy/webhook-repair.ts
  - pipeline-cli/src/hierarchy/webhook-repair.test.ts
  - pipeline-cli/src/hierarchy/webhook-health.ts
  - pipeline-cli/src/hierarchy/webhook-health.test.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: when `gh webhook forward` dies without removing its `cli` hook, every restart fails with `HTTP 422 Hook already exists`, so self-repair must remove that leftover hook before the kickstart (AISDLC-1516). The requirement stands: on the ai-sdlc-enterprise board the feed was down from 2026-12-15T23:41Z until the enterprise planner deleted the hook by hand on 2026-12-17 at 16:03Z (DEC-0107 there; DEC-0106 on 2026-12-14 was the same failure). 2. Deleted: nothing. 3. Simplified: judge the hook on a fresh delivery result instead of a stale one. 4. Accelerated: one repair attempt removes the hook, instead of a person after three failed attempts. 5. Automated: the ping.

**Traced cause (enterprise `<board>/gh-calls.jsonl`).** At 15:16, 15:22 and 15:27Z the repair ran `gh repo view` and `gh api repos/<repo>/hooks --paginate`, both exit 0, and sent no DELETE. `isOrphanForwarderHook` (`webhook-forwarder.ts`) counts a hook as orphaned only when it is a `cli` hook on `https://webhook-forwarder.github.com/hook` whose `last_response.code` is not 2xx. The repository had no events from the outage start until a PR create at 15:32Z and a merge at 15:34Z, so the dead hook still showed its last successful delivery and was judged live. Its 404 came after the repair had used its three attempts. The hook's response at 15:16 was not logged; that step is inferred from the quiet repository. The kickstart detail also read only the first line of stderr, which was empty, so all three attempts say `failed: ` with no reason. The health text (`webhook-health.ts`, "removes its stale hook on its own") claims a removal that did not happen.

**Change.**

1. Before judging a `cli` hook on the forwarder url, `POST repos/<repo>/hooks/<id>/pings`, then reread that hook; judge it on the ping's result. With no forwarder connected the ping returns 404 (seen in the 2026-12-17 manual repair).
2. Only when the forwarder log shows the 422 loop (`forwarderLogFailing`) does the repair ping and delete, so a live forwarder on another machine is never removed for a quiet repo.
3. Every failure in `deleteStaleCliHooks` (list call, parse, repo not resolved, ping, delete) returns a reason, which goes into the attempt `detail`.
4. A failed kickstart's detail carries the exit code and the first non-empty line of stderr, else stdout.
5. The health decision text says a stale hook was removed only when one was; otherwise it gives the reason it was not.

## Acceptance Criteria

- [x] #1 Test: a `cli` hook on the forwarder url whose `last_response.code` is 200, with the forwarder log in the 422 loop and a ping that leaves code 404, is deleted before the kickstart.
- [x] #2 Test: the same hook whose ping leaves code 200 is kept, and the attempt detail says it answered the ping.
- [x] #3 Test: with the forwarder log not failing, no ping and no delete are sent.
- [x] #4 Test: a failed hook list, an unparsable reply and a failed delete each put their reason in the attempt detail.
- [x] #5 Test: a kickstart failing with empty stderr records its exit code and stdout.
- [x] #6 Test: the health decision text claims removal only when the attempt removed a hook.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "webhook forwarder stale hook"` checked on 2026-12-17; no entries cited.
- **Evidence.** ai-sdlc-enterprise board: `gh-calls.jsonl` (repair calls 15:16-15:27Z, manual DELETE of hook 726115857 at 16:03:29Z), `webhook-health.json` (three `kickstart ... failed: ` attempts), `webhook-forward.log` (422 loop); the replacement hook 726355592 has name `cli` and the forwarder url, matching the test's name and url checks.
- **Records.** AISDLC-1516 (orphaned hook recovery), AISDLC-1285, AISDLC-1399; DEC-0106 and DEC-0107 in ai-sdlc-enterprise.
- **Operator, 2026-12-17:** approved this title.

## Final Summary

## Summary

Webhook self-repair now pings and rereads the forwarder's `cli` hook before judging it stale, only while the log shows the 422 loop. Each attempt records what was removed or why not, and the decision text claims a removal only when one happened. Opened as draft PR #3739.

## Changes

- pipeline-cli/src/hierarchy/webhook-forwarder.ts
- pipeline-cli/src/hierarchy/webhook-repair.ts
- pipeline-cli/src/hierarchy/webhook-health.ts
- pipeline-cli/src/hierarchy/webhook-repair.test.ts
- pipeline-cli/src/hierarchy/webhook.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

(1) Because cleanup is now gated on the 422 loop, the first restart after a `websocket: close 1006` no longer cleans hooks; the next attempt does, once the 422 shows. I removed the older AISDLC-1516 test that expected cleanup on 1006. (2) `webhook up` and `webhook down` also use the ping-then-judge check. (3) The reread follows the ping by 2 seconds; if GitHub has not recorded the result by then, a stale 200 keeps the hook until the next attempt. (4) The task file at /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1660/backlog/tasks/ has an uncommitted status change to In Progress that was there before my work. I did not commit it or move the task to backlog/completed/.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
