---
id: AISDLC-1516
title: "Webhook forwarder recovers from its own orphaned hook (HTTP 422 Hook already exists) and health reports a failing forwarder"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - webhook
  - fix
dependencies: []
references:
  - pipeline-cli/src/hierarchy/webhook-health.ts
---

## Description

From about 2026-12-04T18:56Z to 2026-12-06T17:10Z the ai-sdlc webhook forwarder failed 6,892 times with `HTTP 422 ... Hook already exists on this repository` (`.ai-sdlc/dispatch/webhook-forward.log`). A previous `gh webhook forward` run left its `cli` hook (id 720700224, url `https://webhook-forwarder.github.com/hook`, last response 404) on the repository, and every restart refused to create a new one. `webhook-health.json` still said `healthy` (written 2026-12-03), and `status` showed `healthy`/`degraded` with "last event 1d", so nothing escalated. Interim fix 2026-12-06: the planner deleted the orphan hook and ran `cli-hierarchy webhook up --feed gh-forward` once.

**Five-step review (requirements first).**
1. Question: the requirement is that PR events reach the board, and that a broken feed is visible. Neither needs a human.
2. Delete: the silent retry loop on a 422 that cannot succeed by retrying.
3. Simplify: on `Hook already exists`, the forwarder start lists the repo's hooks and deletes only a hook named `cli` whose url is `https://webhook-forwarder.github.com/hook` and whose last response is not 2xx (the forwarder's own orphan; never any other hook), then starts once more. A second 422 marks the feed failing.
4. Accelerate: health derives from the forwarder log and process, not only from the last receipt; a forwarder failing repeatedly turns `webhook:` red in `status` and is sent to the planner once per episode.
5. Automate: Vitest with a fake `gh` returning the 422 and the hook list (orphan, a foreign hook that must survive).

## Context

No knowledge entries matched (`cli-context query "webhook forwarder hook already exists"`). Related: AISDLC-1375 and AISDLC-1376 (earlier webhook fixes); operator ruling 2026-11-22 that planner and dispatch repair webhooks themselves.

## Acceptance Criteria
- [ ] #1 A 422 `Hook already exists` deletes only the forwarder's own non-2xx `cli` hook and retries once; any other hook is untouched (test).
- [ ] #2 A forwarder that keeps failing makes `status` show the webhook as failing, and the planner gets one line per episode.
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
