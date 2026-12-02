---
id: AISDLC-1498
title: "Every reenter request the dispatch host receives gets exactly one reply"
status: In Progress
priority: high
labels:
  - plugin
  - hierarchy
  - bug
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - ai-sdlc-plugin/hooks/hierarchy/register.tsx
  - docs/operations/cli-hierarchy.md
---

## Description

Reported by the ai-sdlc-enterprise planner on 2026-12-02. That planner sent `reenter ENT-73 --note-file <abs path>` with SendMessage to its own roster's operator-dispatch session twice, at about 21:00Z and 22:25Z on 2026-12-01. SendMessage reported success both times. Nothing happened after that: no reply, no escalation file, no reenter in `operator-dispatch.state.json`. ENT-73 stayed failed. At 22:24Z `cli-hierarchy status` showed the dispatch hooks module as "stale: no heartbeat", and by 22:25Z it was "loaded" again. The pane also showed "Update installed · /restart to apply".

The path shipped in v0.49.0 (AISDLC-1488). `session.receive` → `dispatchSessionReceive` (`dispatch.ts:899-918`) → `handleMessage` → `handleReenter` (`dispatch.ts:805`). It needs no model turn. On main, a request can disappear silently in three ways:

1. **Request queued behind a tick, then lost.** If a tick is running, `handleReenter` pushes the request onto `state.reenterQueue` (`dispatch.ts:823-826`). This queue lives only in memory (`dispatch.ts:107-108`) and is drained in `tick()`'s `finally` block. The sender gets no reply at queue time. If the tick hangs, the request waits with no word to the sender. If the module then reloads or the session restarts, the request is gone. This fits the report: a stale heartbeat (a hung tick), then a reload.
2. **Handler error swallowed.** If `handleMessage` throws, the message is consumed as `hierarchy:error` (`dispatch.ts:914-917`). Nothing is logged and nobody is told: no reply, no escalation, no note.
3. **No receipt.** `onReceive` writes a delivery receipt for every role except `operator-dispatch` (`register.tsx:85-90`), so a sender can't tell "received by the module" from "never delivered".

Which of the three hit enterprise is not proven. All three exist on main.

**Five-step review (requirements first).**
1. Question: the requirement is "every reenter request the host receives ends in exactly one reply to the sender: the result, a refusal, or an error". Today the host replies on the direct path only.
2. Delete: no retry loop and no new timer. Delete the `operator-dispatch` exception to receipts.
3. Simplify: (a) When a request is queued behind a tick, reply right away with `reenter <target> queued behind the running tick`. Keep the queue in the module store (`$.store`), not in memory, and drain it on module load as well as after a tick. (b) When the handler throws, reply to the sender with `reenter <target> failed: <error>` and write an escalation file. Do the same for any message the host can't hand to the model. (c) The dispatch session writes the same delivery receipt as other roles.
4. Accelerate: `cli-hierarchy status` on the dispatch side lists queued reenter requests, with their age.
5. Automate: the module does all of this. The sender never has to resend.

## Acceptance Criteria
- [ ] #1 A reenter request received during a tick gets an immediate "queued" reply. It is stored in the module store. When the module reloads with it still queued, it runs, and the sender gets the result. Tests cover the queued reply, the drain after the tick, and the drain on load.
- [ ] #2 When `handleMessage` throws on a reenter request, the sender gets one reply naming the error, and an escalation file is written. A test covers it.
- [ ] #3 The operator-dispatch session writes delivery receipts for inbound messages, like other roles. The sender's `status` shows the receipt. A test covers it.
- [ ] #4 `cli-hierarchy status` on the dispatch side lists pending reenter requests, with their age.
- [ ] #5 `docs/operations/cli-hierarchy.md` (re-entry request section) says that every request gets exactly one reply, and that a queued request survives a restart.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
