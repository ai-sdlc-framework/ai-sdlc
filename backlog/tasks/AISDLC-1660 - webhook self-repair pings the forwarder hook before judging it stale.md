---
id: AISDLC-1660
title: "fix(hierarchy): webhook self-repair pings the forwarder's hook before judging it stale, and reports what it really did"
status: To Do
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

- [ ] #1 Test: a `cli` hook on the forwarder url whose `last_response.code` is 200, with the forwarder log in the 422 loop and a ping that leaves code 404, is deleted before the kickstart.
- [ ] #2 Test: the same hook whose ping leaves code 200 is kept, and the attempt detail says it answered the ping.
- [ ] #3 Test: with the forwarder log not failing, no ping and no delete are sent.
- [ ] #4 Test: a failed hook list, an unparsable reply and a failed delete each put their reason in the attempt detail.
- [ ] #5 Test: a kickstart failing with empty stderr records its exit code and stdout.
- [ ] #6 Test: the health decision text claims removal only when the attempt removed a hook.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "webhook forwarder stale hook"` checked on 2026-12-17; no entries cited.
- **Evidence.** ai-sdlc-enterprise board: `gh-calls.jsonl` (repair calls 15:16-15:27Z, manual DELETE of hook 726115857 at 16:03:29Z), `webhook-health.json` (three `kickstart ... failed: ` attempts), `webhook-forward.log` (422 loop); the replacement hook 726355592 has name `cli` and the forwarder url, matching the test's name and url checks.
- **Records.** AISDLC-1516 (orphaned hook recovery), AISDLC-1285, AISDLC-1399; DEC-0106 and DEC-0107 in ai-sdlc-enterprise.
- **Operator, 2026-12-17:** approved this title.
