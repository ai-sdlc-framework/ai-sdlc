---
id: AISDLC-1768
title: 'feat(pipeline-cli): the control service and desktop app rebuild and restart when main changes'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - control-service
  - desktop-app
priority: high
dependencies: []
references:
  - ai-sdlc-plugin/scripts/check-orchestrator-state.sh
  - pipeline-cli/src/hierarchy/control-service-job.ts
  - pipeline-cli/src/hierarchy/control-service-job.test.ts
  - control-service/src/main.ts
  - control-service/src/server.ts
  - docs/operations/control-service-runbook.md
---

## Description

**Problem.** On 2026-12-25 the operator opened DEC-0662 in the desktop app and saw two stand-in options, although the record on main had four real ones. The control service and the app had run since 2026-12-24 22:46, before the change that reads the new options (AISDLC-1765). The operator wants a service that watches for changes and rebuilds automatically.

**Cause.** When the main checkout is synced, `check-orchestrator-state.sh` prints a warning when the sources of `pipeline-cli` or `orchestrator` changed and their build is old. It does not look at the control service, its contract package or the desktop app. Nothing builds and nothing restarts. The service and the app were both started by hand.

**Second fault, found during the manual rebuild.** Building only `@ai-sdlc/control-service` failed with type errors, because the build of `@ai-sdlc/control-contract` was old. Packages have to be built in dependency order.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: an app that shows an old view of a decision can lead to a wrong answer, so running code must follow main. 2. Deleted: the by-hand start of the service, since `cli-hierarchy service install` already writes a launchd job that restarts it. 3. Simplified: the existing main sync is the trigger, so no new file watcher or daemon is added. 4. Accelerated: only the changed packages and what depends on them are built. 5. Automated: the last step, after build order and swap are safe.

- **Trigger.** A sync of the main checkout that changes the sources of the control service, the desktop app or a package they are built from starts one background build. The sync does not wait for it. A sync during a build leads to one more build afterwards, not to parallel builds.
- **Safe build.** Packages build in dependency order at low process priority, into a side directory. The running files are replaced only when every build succeeded. A failed build leaves the running version alone.
- **Service.** Under the launchd job, the service exits when its own build has been replaced and launchd starts the new one. It finishes a write call in progress first. Without the job, `service status` says that a newer build is waiting.
- **App.** The app reconnects after the service restarts. When a newer app build is ready it shows "Update ready" with a restart button, and restarts by itself only when it is idle and no field holds unsent text.
- **Visible state.** `cli-hierarchy service status` and the app show the commit that is running and the commit of main. A failed build is shown there with its error, and the gap watchdog reports a running version that stays behind main.
- **Off switch.** One setting turns the automatic build off. A project that is not a checkout of this repository never builds.

**Not in this task.** Updates of released, installed apps. They need a signed update feed (AISDLC-1573 and a later RFC).

## Acceptance Criteria

- [x] #1 A sync that changes sources of the service, the app or a package they use starts one background build; a sync that changes none starts no build (tests).
- [x] #2 Two syncs during one build lead to exactly one more build (test).
- [x] #3 Packages build in dependency order; a stale `@ai-sdlc/control-contract` build does not fail the service build (test).
- [x] #4 A failed build leaves the running files unchanged and is shown by `cli-hierarchy service status` (test).
- [x] #5 The service exits after its build is replaced, finishes a write in progress first, and runs the new build under the launchd job (test).
- [x] #6 The app reconnects after a service restart, shows "Update ready" for a new app build, and does not restart by itself while a field holds unsent text (tests).
- [x] #7 `cli-hierarchy service status` prints the running commit and the commit of main, and the watchdog reports a version that stays behind (tests).
- [x] #8 The off switch and the behaviour outside this repository are tested, and `docs/operations/control-service-runbook.md` describes the update path.
- [x] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed by the planner on 2026-12-23 and not filed until the operator hit the problem; approved by the operator in the planner session on 2026-12-25.
- **Related.** AISDLC-1765 (the change the old build did not have), AISDLC-1573 (signed app build), AISDLC-1574 (published packages).
- **Knowledge store.** `cli-context query "desktop app control service rebuild restart"` returned no entries on 2026-12-25.

## Final Summary

## Summary

Fixed the coverage failure: a watchdog test was reading this machine's real AI-SDLC timings and log files and exceeded 30 s under load. The test's environment now turns those sources off; no production code changed in this round.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1768/pipeline-cli/src/hierarchy/watchdog.test.ts

## Design decisions

`pnpm --filter ./pipeline-cli test:coverage` now exits 0 (695 test files passed, 2 skipped; 14643 tests passed). The `failed-verdict` reader took about 850 ms per run on this host and the test runs it three times; the test now finishes in about 20 ms. The acceptance criteria are carried over from the earlier commit on this branch; I did not re-check each one this round. Committed only, not rebased or pushed, as instructed for this round.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (28841 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
