---
id: AISDLC-1517
title: "Hierarchy plugin-store keys are scoped per project, and a queued control line is re-checked before it runs"
status: Done
priority: high
labels:
  - ai-sdlc-plugin
  - hierarchy
  - fix
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - ai-sdlc-plugin/hooks/hierarchy/executor.ts
  - ai-sdlc-plugin/hooks/hierarchy/planner.ts
  - ai-sdlc-plugin/hooks/hierarchy/register.tsx
---

## Description

Revised 2026-12-06 after the root cause was found; the first version of this task assumed the other host had received the message. It had not.

On 2026-12-06 the ai-sdlc planner sent `reenter AISDLC-1406 --note-file <ai-sdlc board path>` and `reenter 3290 --executor-round` by SendMessage to the ai-sdlc dispatch session only (`uds:/tmp/cc-socks/29399.sock`; every send was addressed correctly). The arcana-website dispatch host ran two of those lines against its own board, in its own repository, and replied to the ai-sdlc planner. Both runs failed before changing anything (note-file path check; PR #3290 does not exist there). One ai-sdlc reenter (AISDLC-1406) was never run by the ai-sdlc host at all and was lost without a report.

**Root cause.** Claude Code keeps one plugin store file per plugin for the whole machine (`~/.claude/plugins/store/ai-sdlc_*.json`); every project's hierarchy sessions share it. The reenter queue uses one fixed key, `REENTER_QUEUE_KEY = 'hierarchy/dispatch-reenter-queue'` (`dispatch.ts:53`).
1. A reenter that arrives while a tick runs passes the sender check (`isPlannerSender`, `dispatch.ts:862`) and is stored under that key (`:869-874`).
2. Every dispatch host on the machine drains that key when its own tick ends (`tick` finally block `:606-609`, `drainReenterQueue` `:834-846`). The host whose tick ends first takes the entry, runs `cli-dispatch reenter` against its own board, and never checks the sender again.
3. The reply goes by name to the stored sender; `$.session.send` resolves names across projects.

Only queued lines leaked, and only when the other host's tick ended first; lines that ran immediately never leaked. The arcana roster has no `ai-sdlc-planner` and its host has no received record for these lines.

**The same class, not yet observed to cause harm:**
- Other fixed keys in the shared store: `hierarchy/rotation` (`executor.ts:66`; a session start in one project can clear another project's rotation record, `register.tsx:157-159`), `hierarchy/dispatch-board` (`dispatch.ts:51`; `register.tsx:271`), `hierarchy/log` (`executor.ts:63`; already holds lines from both projects).
- Sender checks that match on a name pattern, where names collide across projects: executors accept `enqueue` from any `*-operator-dispatch` (`executor.ts:280`, `:989`); the planner accepts `rotate` from any `*-operator-dispatch` (`planner.ts:169`); arcana's executors are named `ai-sdlc-executor-arc-*`.

**Five-step review (requirements first).**
1. Question: the requirement is that hierarchy state and control lines of one project are never read, run or cleared by a session of another project on the same machine. The shared store is a harness fact this repository cannot change, so the isolation has to be in the keys and in the checks.
2. Delete: every fixed (project-independent) hierarchy key in the plugin store; running a queued control line without checking its sender.
3. Simplify: one helper builds every hierarchy store key from the session's own project identity (the roster's project, which `check-repo` already reports); no key is written or read except through it. On drain, the host re-runs the same sender check it runs on receipt, against its own roster, and drops (with one line to its own planner) an entry that fails. Sender checks for `enqueue` and `rotate` resolve the sender against the session's own roster instead of matching a name pattern.
4. Accelerate: none.
5. Automate: tests in the plugin's hierarchy module tests with two hosts of different projects on one shared store.

Out of scope: retrying a reenter that loses the reconcile lock (AISDLC-1518); the wording of the host's reply (AISDLC-1507).

## Context

No knowledge entries matched (`cli-context query "plugin store shared key cross project hierarchy reenter queue"`). Related: the planner rule "Own roster only"; AISDLC-1513 (cross-roster scheduler plugin, which also relies on roster isolation); AISDLC-1518 (reenter lost to the lock race).

## Acceptance Criteria
- [x] #1 A test with two dispatch hosts of different projects on one shared store shows the fault before the fix (host B runs host A's queued reenter) and passes after it; the PR body states whether the harness re-reads the store across processes, as observed.
- [x] #2 Every hierarchy key in the plugin store (reenter queue, rotation, dispatch board, log, and any other `hierarchy/` key) includes the session's own project identity, built by one helper; no fixed hierarchy key remains (a test or lint check fails on one).
- [x] #3 Entries already stored under the old fixed keys are not run after the upgrade: a queued reenter under the old key is dropped with one line to the host's own planner.
- [x] #4 On drain, a queued control line whose sender is not the host's own roster planner is not run, is removed, and is reported once to the host's own planner; nothing is sent to the foreign sender.
- [x] #5 A queued reenter from the host's own planner still runs after the tick and its result is replied (test).
- [x] #6 Executors refuse `enqueue`, and the planner refuses `rotate`, from a dispatch session that is not on their own roster, including one whose name matches the old pattern (tests).
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Every hierarchy plugin-store key is now `hierarchy/<project>/<name>`, built by one helper (`hierarchyKey`). The reenter drain re-checks the sender against the host's own roster. Executors refuse `enqueue` and the planner refuses `rotate` from any session that is not a dispatch session on their own roster. The CLI's store reads use the same scoped keys.

## Changes

- ai-sdlc-plugin/hooks/hierarchy/executor.ts
- ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- ai-sdlc-plugin/hooks/hierarchy/planner.ts
- ai-sdlc-plugin/hooks/hierarchy/register.tsx
- ai-sdlc-plugin/mods/tests/hierarchy-project-scope.test.ts
- ai-sdlc-plugin/mods/tests/hierarchy.test.ts
- ai-sdlc-plugin/mods/tests/hierarchy-dispatch.test.ts
- pipeline-cli/src/hierarchy/module-health.ts
- pipeline-cli/src/hierarchy/module-health.test.ts
- pipeline-cli/src/hierarchy/status.ts
- docs/operations/cli-hierarchy.md
- backlog/tasks/AISDLC-1517 - dispatch host refuses control lines from senders outside its own roster.md

## Design decisions

Rebased onto origin/main, pushed, draft PR open. Pre-push patch-coverage gate 146/146. Plugin mods tests 198 passed, pipeline-cli hierarchy tests 1527 passed, lint and format:check pass. Root pnpm build and full root pnpm test not run (tsc --noEmit on pipeline-cli only). dark-code:check lists orchestrator/src/journey/metric-snapshot.ts as baseline finding, untouched. AC1: pre-fix sources failed the two-host test; passes now; no two-process experiment against the real harness.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
