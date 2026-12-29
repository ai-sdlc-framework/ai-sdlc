---
id: AISDLC-1879
title: 'feat(dispatch): snapshot a GitHub issue at claim and take it onto the board'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - dispatch
  - tracker
  - rfc-0065
priority: medium
dependencies:
  - AISDLC-1878
assumes: [RFC-0065]
references:
  - spec/rfcs/RFC-0065-native-tracker-issue-execution.md
  - pipeline-cli/src/dispatch/enqueue.ts
  - pipeline-cli/src/dispatch/types.ts
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/cli/dispatch.ts
  - pipeline-cli/src/steps/01-validate.ts
  - pipeline-cli/src/steps/04-flip-status.ts
  - pipeline-cli/src/steps/05-build-dev-prompt.ts
  - pipeline-cli/src/steps/07-build-review-prompts.ts
  - pipeline-cli/src/dor/secret-redact.ts
  - pipeline-cli/src/hierarchy/orient.ts
  - spec/schemas
---

## Description

**Problem.** A work item on the board must be a backlog file. An executor builds its worktree from `origin/main`, where the text of an issue is not.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the specification must be in the branch so reviewers and CI read one text. 2. Deleted: a mirror that is kept in step. 3. Simplified: one redacted file written once. 4. Accelerated: GitHub only. 5. Automated last: no feed.

- Manifest `spec.source` (`source`, `key`, `url`, `snapshotPath`, `snapshotAt`, `snapshotSha256`); exactly one of `spec.source` and `spec.taskFile` (schema and type).
- At claim, write `.ai-sdlc/work-items/<board-id>.md`, secrets redacted first; reviewers compare the recorded hash, and a changed file is a blocking finding. A planner re-entry takes a new snapshot.
- `enqueue` and `claimNext` accept GitHub references. Until the source configuration of AISDLC-1880 exists, only the current GitHub trust rule admits one, checked at enqueue and at claim.
- Require a checklist under "Acceptance criteria"; otherwise refuse, comment on the issue quoting the heading, and add a clarification label. A missing criterion is never invented. Dependencies come from the brief `after` only.
- Unreachable tracker at claim: the claim is refused, the item stays queued, the reason is on the board held line and in orientation. A rate limit is reported as a dependency limit; no throttle.

## Acceptance Criteria

- [ ] #1 Manifests written before this change still validate and claim (test).
- [ ] #2 Enqueue of an untrusted or criteria-less issue is refused and writes nothing (test).
- [ ] #3 A planted secret does not reach the snapshot (test).
- [ ] #4 A snapshot edited after claim is reported to the reviewers (test).
- [ ] #5 With the tracker unreachable the item stays queued with the reason (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0065, OQ-1 to OQ-9 resolved by the operator on 2026-12-13 (DEC-0495 to DEC-0503); approved on 2026-12-28. Engineering, Operator and Security signed; Product review is pending (Alexander Kline) and the id form, adapter placement, write-back and issue form are provisional until then.
- **State on main (2026-12-28).** No tracker work-item code exists; `gh:<n>` is the only issue path, outside the board.
- **Order.** The RFC lists the trust gate in phase 5, after enqueue in phase 3. This task therefore applies the current GitHub rule from the first enqueue, so nothing is admitted ungated.
