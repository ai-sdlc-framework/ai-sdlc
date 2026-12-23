---
id: AISDLC-1700
title: "feat(pipeline-cli): every open RFC question on main has a decision record"
status: To Do
priority: high
labels:
  - decisions
  - rfc
  - ci
dependencies: []
assumes: [RFC-0007, RFC-0011, RFC-0012, RFC-0035]
references:
  - scripts/check-rfc-oq-counts.mjs
  - pipeline-cli/src/dor/upstream-oq-gate.ts
  - pipeline-cli/src/cli/decisions.ts
  - docs/operations/agent-governance-reference.md
---

## Description

The operator could not find the Open Questions of our RFCs in the Decision Catalog (2026-12-23). RFC-0035 section 12 and `docs/operations/agent-governance-reference.md` say that Open Questions project into the catalog. No code does this. The only automatic writer is `pipeline-cli/src/dor/decision-point.ts`, which files a question under a task just before dispatch. In practice a record was added only together with its answer, so a waiting question was never visible.

54 researched questions were opened by hand in #3915. This task keeps the catalog complete from then on.

## Context

- Knowledge entries: `dec-0035`, `dec-0468`.
- RFC-0035 OQ-7: the RFC stays the source of the question text; the catalog holds the events and refers back to the RFC. This task keeps that.
- `cli-decisions add` refuses a record without a passing evidence ledger, except for `subagent-escalation`. A question in a new draft RFC has no research yet, so it cannot be recorded today. `cli-decisions evidence attach` can add the ledger later.
- Known limits of the question reader: it misses table and bullet questions (RFC-0007, RFC-0012), stops at a `#` line in a code block (RFC-0011), and reads a check mark without the word "Resolution" as open (RFC-0012 items 1 to 4).

**Five-step review (requirements first).** 1. Requirement questioned: the operator asked for it; an open question nobody can see waits forever. 2. Delete: no second question parser and no scheduled sync job. 3. Simplify: extend the existing count check. 4. Accelerate: one command opens the missing records of an RFC. 5. Automate: the check runs in CI, last.

**Fix.**

- A command opens one record for each unresolved question of an RFC that has none, with source `rfc-open-question`, scope `rfc:RFC-NNNN` and the question id in the summary. It writes nothing for a question that already has a record.
- Such a record may be opened without a ledger and shows that research is missing. The answer gate does not change: an answer still needs a passing ledger.
- `check-rfc-oq-counts.mjs` fails when an RFC has an unresolved question with no record, and names the RFC, the line and the command. Questions that have no record when this lands go in a baseline that may only shrink.

## Acceptance Criteria

- [ ] #1 For an RFC with three unresolved questions, one of them recorded, the command opens exactly two records; a second run opens none. A test pins both.
- [ ] #2 A record opened this way without a ledger is listed as open and marked as not researched, and `cli-decisions answer` still refuses it until a passing ledger is attached. A test pins the refusal.
- [ ] #3 `cli-decisions add` for every other source still refuses a missing ledger.
- [ ] #4 The CI check fails for an unresolved question with no record in any state, and its message names the RFC, the line and the command that fixes it.
- [ ] #5 The check matches the records of #3915 to their questions, including ids such as `OQ-10.1`, without a baseline entry for them.
- [ ] #6 The baseline fails the check when it grows.
- [ ] #7 The governance reference describes what the code does.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
