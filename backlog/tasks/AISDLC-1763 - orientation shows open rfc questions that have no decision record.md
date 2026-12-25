---
id: AISDLC-1763
title: 'fix(pipeline-cli): orientation shows open RFC questions that have no decision record'
status: To Do
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - planner
  - decision-catalog
  - bug
priority: medium
dependencies: []
assumes: [RFC-0001, RFC-0012, RFC-0036, RFC-0037, RFC-0038, RFC-0039, RFC-0040]
references:
  - pipeline-cli/src/hierarchy/orient.ts
  - pipeline-cli/src/decisions/rfc-oq-records.ts
  - pipeline-cli/src/dor/upstream-oq-gate.ts
  - pipeline-cli/src/cli/decisions.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** On 2026-12-25 `cli-hierarchy orient --role planner` printed `decisions: 0 open, 0 design` while 25 questions of RFC-0037, RFC-0038, RFC-0039 and RFC-0040 were open. The line counts catalog records only, and those questions had none: AISDLC-1700 put them in `spec/rfcs/open-question-record-baseline.json`, so the CI check passed and nothing showed them. The operator found the gap. The 25 records are now open (DEC-0661 to DEC-0685); this task stops the next gap from staying hidden.

**What the baseline still holds, and why it is not open work.** RFC-0001 (2) is the template. RFC-0036 (2) are the `1. ?` and `2. ?` lines of a sample inside a code block. RFC-0012 (4) are answered in the text with a check mark and no `Resolution:` marker.

**What the reader misses.** RFC-0012 also lists Q5 to Q8 as `- **Q5: ...` bullets, which the reader does not see. Whether those four are still open was not checked.

**Related fault.** `cli-decisions open-rfc-questions` run from the main checkout is refused with the advice to pass `--file`, and `--file` is then refused as not supported. The working way is to run it in a linked worktree with `-w <worktree>`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator reads "0 open" as "nothing waits for a decision", so the line must not say that while a question waits. 2. Deleted: the baseline entries that are not questions, so the new count starts at zero. 3. Simplified: reuse `findUnrecordedOqs`; no second parser and no new store. 4. Accelerated: a gap shows at the next orientation. 5. Automated: no new job; the CI check stays as it is.

- **Show the count.** When an RFC has an open question without a record, `orient` prints one line under the decisions line with the total, each RFC with its number, and the command that opens the records. With none it prints nothing. The baseline does not hide a question from this line. The output stays within the 8,000 character budget.
- **Skip what is not a question.** The reader ignores lines in fenced code blocks, and the count leaves out the RFC template. The check mark items of RFC-0012 get a `Resolution:` marker in the RFC text, with no change of meaning. Then empty the baseline.
- **Read the `- **Qn: ...` bullets.** If RFC-0012 Q5 to Q8 then count as open, open their records; do not answer them. The reader is shared with the DoR upstream-question gate, so the PR body lists every RFC whose count changes.
- **Correct the advice.** The refusal of `open-rfc-questions` in the main checkout names the way that works.

## Acceptance Criteria

- [ ] #1 With two unrecorded questions in one RFC and one in another, `orient` prints the total 3, both RFC ids with their numbers, and the command (test).
- [ ] #2 A question listed in the baseline is still counted by `orient` (test).
- [ ] #3 With no unrecorded question `orient` prints no such line, and the output stays within the budget (test).
- [ ] #4 Lines in a fenced code block are not read as questions (test).
- [ ] #5 A `- **Q5: ...` bullet is read as a question (test), and the PR body lists every RFC whose count changed, with the old and new number.
- [ ] #6 `open-question-record-baseline.json` is empty, and `pnpm rfc:check` passes.
- [ ] #7 `open-rfc-questions` in the main checkout without an active task names a command that works (test).
- [ ] #8 `docs/operations/cli-hierarchy.md` and `ai-sdlc-plugin/commands/planner.md` describe the new line.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** The operator approved this task on 2026-12-25.
- **Related.** AISDLC-1700 (records for open questions, the baseline), AISDLC-1546 (`orient`), AISDLC-1580 (the count check).
- **Knowledge store.** `cli-context query "RFC open questions decision record planner orientation"` returned no entries on 2026-12-25.
