---
id: AISDLC-1878
title: 'feat(pipeline-cli): a tracker adapter contract with GitHub behind it'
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
  - AISDLC-1877
assumes: [RFC-0065]
references:
  - spec/rfcs/RFC-0065-native-tracker-issue-execution.md
  - pipeline-cli/src/next-step/gh-issue.ts
  - pipeline-cli/src/next-step/next-step.ts
  - dogfood/src/dispatch-from-issue.ts
  - reference/src/adapters/interfaces.ts
  - reference/src/adapters/github
  - reference/src/adapters/resolve-secret.ts
---

## Description

**Problem.** The GitHub issue path loads its fetch from `dogfood/dist/`, so it works in this repository only, and no contract carries who wrote an issue.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the trust gate needs the author, which `IssueTracker` lacks. 2. Deleted: claim methods and eight-method implementers. 3. Simplified: one read and the comment calls. 4. Accelerated: wrap the reference adapter. 5. Automated last: nothing is enqueued yet.

- New contract in `pipeline-cli`: read one issue as a task specification (title, description, criteria text, state, labels, required author and, where reported, last editor) and write back comments.
- GitHub wrapper over the reference adapter; move the fetch out of `dogfood/`.
- Keep the current trust rule (author association OWNER, MEMBER, COLLABORATOR or the `execute-approved` label), the size caps and the untrusted fencing.
- An issue with no reported author is refused.

## Acceptance Criteria

- [ ] #1 `gh:<n>` works from a repository with no `dogfood/` directory (test).
- [ ] #2 The existing trust and size cap tests pass against the new path.
- [ ] #3 An issue without an author is refused (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0065, OQ-1 to OQ-9 resolved by the operator on 2026-12-13 (DEC-0495 to DEC-0503); approved on 2026-12-28. Engineering, Operator and Security signed; Product review is pending (Alexander Kline) and the id form, adapter placement, write-back and issue form are provisional until then.
- **State on main (2026-12-28).** No tracker work-item code exists; `gh:<n>` is the only issue path, outside the board.
