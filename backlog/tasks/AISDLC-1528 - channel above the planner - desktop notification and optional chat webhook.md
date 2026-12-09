---
id: AISDLC-1528
title: "channel above the planner: desktop notification always, chat webhook when configured (gap watchdog RFC, phase 4)"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - gap-watchdog
  - phase-4
  - security
dependencies:
  - AISDLC-1525
references:
  - pipeline-cli/src/hierarchy/stall-notice.ts
  - pipeline-cli/src/hierarchy/escalation-file.ts
  - pipeline-cli/src/hierarchy/status.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

The gap watchdog RFC OQ-3 (operator, 2026-12-06): the channel above the planner is a desktop notification always, plus a chat webhook when one is configured. Both carry the same message, with no severity levels. Nothing is posted to GitHub (the REST quota ran out on 2026-11-27, DEC-0445). The channel must not depend on a hierarchy session or on the subscription quota, so the watchdog process sends it.

**What is sent.** Only an escalation where the planner is the holder, is not running, or has not acted within the row's limit, and a watchdog-to-planner delivery that stayed unconfirmed (AISDLC-1525). Not every report. It is repeated every 60 minutes while it stays open. Escalations are re-raised until answered: an escalation file in `escalations/` that is unanswered past 60 minutes is raised again to the planner each hour, and goes to this channel once the planner has not acted within the limit (today one escalation is sent once and never again, failure g of the RFC).

**Desktop notification.** Reuse `desktopNotice` in `stall-notice.ts`, which has no installed job today.

**Webhook.** One destination per repository; routing per person is not built. The URL is a secret read from the environment of the watchdog job (name it `AI_SDLC_WATCHDOG_WEBHOOK_URL`), never from a committed file, never written to `watchdog.jsonl`, the report, a log or an error message (log the host name at most). The post is HTTPS only, has a timeout of 10 seconds, follows no redirects, and its body is built from the gap's fields with no shell. How the launchd job of AISDLC-1524 receives the variable without the value entering a committed file is part of this task; state it in the PR. The security reviewer reads this task's PR.

**A failed send is not silent.** Each send result is appended to `watchdog.jsonl`; the desktop notification fires whether or not the webhook post succeeded; `status` shows the last failed send.

Out of scope: per-person routing, severity levels, any GitHub post.

## Context

No knowledge entries matched (`cli-context query "watchdog hand-off gap stall dispatch launchd"`). Source: the workflow gap watchdog RFC, Signed Off by Engineering and Operator on 2026-12-06, PR #3332; the text needed is restated here because the RFC file may not be on `main` when this task starts.

## Acceptance Criteria
- [ ] #1 An escalation unanswered past 60 minutes is raised again to the planner every 60 minutes until answered (tests with an injected clock).
- [ ] #2 An escalation whose holder is the planner, whose planner is not running, or that the planner has not acted on within the limit sends a desktop notification, and repeats every 60 minutes while open (tests).
- [ ] #3 An unconfirmed watchdog-to-planner delivery is sent on this channel (test).
- [ ] #4 With `AI_SDLC_WATCHDOG_WEBHOOK_URL` unset only the desktop notification is sent; set, both carry the same message (tests).
- [ ] #5 The webhook URL appears in no file the watchdog writes and in no error text (test greps the outputs); a non-HTTPS URL is refused; the post times out at 10 seconds and follows no redirect (tests).
- [ ] #6 A failed post is recorded in `watchdog.jsonl`, the desktop notification still fires, and `status` shows the last failed send (tests).
- [ ] #7 Nothing is sent for a gap whose outcome is `report` or `repair` (test).
- [ ] #8 The PR states how the job receives the secret; `docs/operations/cli-hierarchy.md` documents the setting and what the channel carries.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
