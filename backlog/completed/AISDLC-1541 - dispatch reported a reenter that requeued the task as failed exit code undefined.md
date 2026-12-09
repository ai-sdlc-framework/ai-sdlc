---
id: AISDLC-1541
title: "Dispatch reported a reenter that requeued the task as 'failed: exit code undefined'"
status: Done
priority: medium
labels:
  - hierarchy
  - dispatch
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - ai-sdlc-plugin/hooks/dispatch-routing.test.mjs
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

On 2026-12-08 the planner sent `ai-sdlc-operator-dispatch` the line `reenter 3346 --executor-round --note-file <board>/notes/reenter-3346-planner-note.md`. The host replied `reenter 3346 queued behind the running tick`, then `reenter 3346 failed: exit code undefined`. The request had in fact worked: `.ai-sdlc/dispatch/queue/AISDLC-1508.dispatch.json` was written at 2026-12-08T20:45:33Z, `dispatchedBy: ai-sdlc-operator-dispatch`, carrying the planner note. Believing it failed, the planner ran `cli-dispatch reenter 3346 --executor-round` itself (refused by the loop guard, `reentry@21faa8b x2`, because the first one had counted) and then sent a `--developer-round` request, which the host correctly refused with `AISDLC-1508 is not in done/`. One false failure cost three extra round trips and nearly a duplicate round.

On current main, `runReenter` in `ai-sdlc-plugin/hooks/hierarchy/dispatch.ts` cannot produce `exit code undefined` for a completed run: `runCli` defaults the code to 0, and a rejected run is reported as `did not report` (AISDLC-1507, landed 2026-12-06, PR #3344). The installed plugin cache this machine has for adopters, 0.50.0 (2026-12-01), predates AISDLC-1507 and has no `describeRunEnd`. So the likeliest cause is that the dispatch host loaded a hooks build older than main, and nothing shows which build a host runs.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: the planner must be able to trust a reenter reply; a fix already on main is worthless while the host runs an older build and nobody can see that. 2. Delete: no new reply wording if AISDLC-1507's wording already covers it. 3. Simplify: first prove which build ran; fix the reply code only if main still reproduces. 4. Accelerate: a stale host is visible in one `status` line. 5. Automate: a test pins the reply for a run that succeeds with empty stdout and no exit code field.

- Establish which hooks module build the `ai-sdlc-operator-dispatch` host loaded on 2026-12-08 (plugin dir, version, commit) and record it in the PR.
- If main still reproduces: fix `runReenter` so a run whose effect happened is never reported as `failed`.
- `cli-hierarchy status` prints, for each model-less host (operator-dispatch), the hooks module version or commit it loaded and flags one older than the checkout's.

## Acceptance Criteria

<!-- AC:BEGIN -->
- [x] #1 The PR states which hooks build the dispatch host ran when it replied `exit code undefined`, with the evidence.
- [x] #2 A test drives `runReenter` with a process result that has no exit code field and empty stderr and asserts the reply is not `failed: exit code undefined`.
- [x] #3 `cli-hierarchy status` shows the hooks build each dispatch host loaded and flags a host older than the checkout.
- [x] #4 `docs/operations/cli-hierarchy.md` says how to read that line and how to reload a stale host.
<!-- AC:END -->

## Context

- `cli-context query "reenter dispatch reply"` and `"process run exit code"` returned no knowledge entries on 2026-12-08.
- AISDLC-1479 (rejected run recorded truthfully), AISDLC-1498 (one reply per reenter), AISDLC-1507 (rejected or signalled reenter reported truthfully), AISDLC-1105 (loop guard).

## Final Summary

## Summary

Main already reports a run with no exit code field as 'ran', so `runReenter` is unchanged and a test now pins that. Heartbeats carry `HOOKS_MODULE_BUILD` and `cli-hierarchy status` flags a dispatch host that loaded an older build than the checkout, with docs on how to read the line and reload the host.

## Changes

- ai-sdlc-plugin/hooks/hierarchy/executor.ts
- ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- ai-sdlc-plugin/hooks/dispatch-routing.test.mjs
- pipeline-cli/src/hierarchy/module-health.ts
- pipeline-cli/src/hierarchy/module-health.test.ts
- pipeline-cli/src/hierarchy/status.ts
- docs/operations/cli-hierarchy.md
- backlog/tasks/AISDLC-1541 - dispatch reported a reenter that requeued the task as failed exit code undefined.md

## Design decisions

AC1 is inferred, not proven: the host wrote no build into its heartbeat before this PR. The installed 0.50.0 plugin cache has no describeRunEnd and builds 'exit code undefined' for a rejected run (dispatch.ts line 801); 0.51.0 has the AISDLC-1507 fix. HOOKS_MODULE_BUILD has to be bumped by hand with any change under hooks/hierarchy/, and no gate enforces that. Commitlint rejected the 'hierarchy' scope, so the commit uses 'hooks'. The first push failed the orchestrator typecheck until I ran pnpm build after the rebase; the second push went through. The pre-push hook also printed a dark-code note about orchestrator/src/journey/metric-snapshot.ts, which I did not touch.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
