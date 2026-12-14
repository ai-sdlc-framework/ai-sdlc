---
id: AISDLC-1620
title: 'fix(security): resolve the 17 open high-severity CodeQL alerts'
status: To Do
assignee: []
created_date: '2026-12-14'
labels:
  - security
  - fix
priority: high
dependencies: []
references:
  - pipeline-cli/src/steps/11-push-and-pr.ts
  - pipeline-cli/src/cli/file.ts
  - orchestrator/src/runtime/git-env.ts
  - pipeline-cli/src/hierarchy/webhook-forwarder.ts
  - pipeline-cli/src/hierarchy/watchdog-job.ts
  - pipeline-cli/src/labels/task-file.ts
  - pipeline-cli/src/review-staged/pipeline.ts
  - pipeline-cli/src/hierarchy/transcript-recall.ts
  - pipeline-cli/src/hierarchy/superseded.ts
  - pipeline-cli/src/knowledge/retrieval/service.ts
  - scripts/check-rfc-docs.mjs
  - desktop-app/scripts/gallery-export.test.ts
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: 17 high-severity CodeQL alerts are open on main and none has a task. The operator asked on 2026-12-14 to fix the issues behind the alerts. 2. Deleted: no change to the CodeQL configuration or query suites, and no blanket suppression. 3. Simplified: fix in code where the alert is real; where it is a false positive, write the reason, and the planner dismisses the alert after landing. 4. Accelerated: none. 5. Automated: none.

| Alert | Rule | Location (main c3ffcb984) |
|---|---|---|
| 176 | js/second-order-command-line-injection | orchestrator/src/runtime/git-env.ts:79 |
| 254, 258 | js/second-order-command-line-injection | pipeline-cli/src/steps/11-push-and-pr.ts:459, :420 |
| 274, 275 | js/second-order-command-line-injection | pipeline-cli/src/cli/file.ts:715 |
| 206 | js/polynomial-redos | pipeline-cli/src/review-staged/pipeline.ts:361 |
| 264 | js/polynomial-redos | pipeline-cli/src/labels/task-file.ts:54 |
| 276 | js/polynomial-redos | pipeline-cli/src/hierarchy/watchdog-job.ts:40 |
| 281 | js/polynomial-redos | pipeline-cli/src/hierarchy/webhook-forwarder.ts:64 |
| 269 | js/weak-cryptographic-algorithm | pipeline-cli/src/hierarchy/webhook-forwarder.ts:63 |
| 251 | js/incomplete-sanitization | pipeline-cli/src/hierarchy/superseded.ts:193 |
| 271 | js/incomplete-sanitization | scripts/check-rfc-docs.mjs:1225 |
| 277 | js/incomplete-sanitization | pipeline-cli/src/knowledge/retrieval/service.ts:242 |
| 253 | js/bad-tag-filter | pipeline-cli/src/hierarchy/transcript-recall.ts:87 |
| 278, 279, 280 | js/bad-tag-filter | desktop-app/scripts/gallery-export.test.ts:48, :56, :93 |

Markers: security-alert:codeql:176 security-alert:codeql:206 security-alert:codeql:251 security-alert:codeql:253 security-alert:codeql:254 security-alert:codeql:258 security-alert:codeql:264 security-alert:codeql:269 security-alert:codeql:271 security-alert:codeql:274 security-alert:codeql:275 security-alert:codeql:276 security-alert:codeql:277 security-alert:codeql:278 security-alert:codeql:279 security-alert:codeql:280 security-alert:codeql:281

**Guidance:** for second-order injection (git/gh arguments built from branch names, refs or task data), pass arguments as an array to `execFile`/`spawn`, and put `--` before positional values that could start with `-`. For ReDoS, use a bounded or linear pattern, or a non-regex parse. For a weak hash, use SHA-256 unless an external protocol fixes the algorithm (for example a webhook signature scheme), in which case that protocol is the dismissal reason. For incomplete sanitization, escape every occurrence (global replace, or an escape function that covers backslashes too).

## Acceptance Criteria

- [ ] #1 Each of the 17 alerts is either fixed in code with a regression test that exercises the hostile input (a `-`-prefixed ref, a ReDoS string that finishes under 100 ms, a string with repeated metacharacters), or listed in a PR-body table "Dismiss after landing" with alert number, dismissal reason (`false positive` or `used in tests`) and a one-sentence code-reading justification.
- [ ] #2 The CodeQL check on the PR reports none of the fixed alerts as still present.
- [ ] #3 No change to `.github/codeql/**` or CodeQL workflow settings.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "security alerts dependabot codeql token"` returned no entries on 2026-12-14.
- **Evidence 2026-12-14:** `gh api repos/ai-sdlc-framework/ai-sdlc/code-scanning/alerts?state=open` (59 open: 17 high CodeQL in this task; 36 medium CodeQL and 6 Scorecard in AISDLC-1621 and AISDLC-1619).
- **Sequencing:** AISDLC-1621 edits the same files (`11-push-and-pr.ts`) and depends on this task.
