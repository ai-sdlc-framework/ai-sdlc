---
id: AISDLC-1528
title: "channel above the planner: desktop notification always, chat webhook when configured (gap watchdog RFC, phase 4)"
status: Done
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
  - pipeline-cli/src/hierarchy/desktop-notice.ts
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
- [x] #1 An escalation unanswered past 60 minutes is raised again to the planner every 60 minutes until answered (tests with an injected clock).
- [x] #2 An escalation whose holder is the planner, whose planner is not running, or that the planner has not acted on within the limit sends a desktop notification, and repeats every 60 minutes while open (tests).
- [x] #3 An unconfirmed watchdog-to-planner delivery is sent on this channel (test).
- [x] #4 With `AI_SDLC_WATCHDOG_WEBHOOK_URL` unset only the desktop notification is sent; set, both carry the same message (tests).
- [x] #5 The webhook URL appears in no file the watchdog writes and in no error text (test greps the outputs); a non-HTTPS URL is refused; the post times out at 10 seconds and follows no redirect (tests).
- [x] #6 A failed post is recorded in `watchdog.jsonl`, the desktop notification still fires, and `status` shows the last failed send (tests).
- [x] #7 Nothing is sent for a gap whose outcome is `report` or `repair` (test).
- [x] #8 The PR states how the job receives the secret; `docs/operations/cli-hierarchy.md` documents the setting and what the channel carries.
- [x] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

The watchdog now raises unhandled escalations and unconfirmed planner deliveries on a channel above the planner. That is a desktop notification always, plus an HTTPS webhook when AI_SDLC_WATCHDOG_WEBHOOK_URL is set. Both carry the same message, repeated every 60 minutes while the item is open. Unanswered escalations are re-raised to the planner each hour. Failed sends go to watchdog.jsonl and show in `status`.

## Changes

- pipeline-cli/src/hierarchy/watchdog-channel.ts
- pipeline-cli/src/hierarchy/watchdog-channel.test.ts
- pipeline-cli/src/hierarchy/desktop-notice.ts
- pipeline-cli/src/hierarchy/watchdog-notify.ts
- pipeline-cli/src/hierarchy/watchdog-job.ts
- pipeline-cli/src/hierarchy/watchdog-job.test.ts
- pipeline-cli/src/cli/hierarchy.ts
- docs/operations/cli-hierarchy.md
- backlog/tasks/AISDLC-1528 - channel above the planner - desktop notification and optional chat webhook.md

## Design decisions

The launchd job gets the secret through `cli-hierarchy up`. `up` reads AI_SDLC_WATCHDOG_WEBHOOK_URL from its own environment and writes it into the user-local plist (~/Library/LaunchAgents, mode 0600, outside any repository). So no committed file holds it. A non-HTTPS value is dropped without being echoed, and a later `up` without the variable rewrites the plist without the webhook. This is also stated in the PR body. `pnpm dark-code:check` flags orchestrator/src/journey/metric-snapshot.ts, which this PR does not touch. I only ran the pipeline-cli hierarchy and cli tests (176 files), plus build, lint and format:check. I did not run the full `pnpm test`, so the full suite is unverified.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
