---
id: AISDLC-1757
title: 'feat(pipeline-cli): the security review of a fork PR starts by itself within a daily budget'
status: To Do
assignee: []
created_date: '2026-12-25'
labels:
  - contributors
  - ci
  - pipeline-cli
priority: high
dependencies: []
references:
  - .github/workflows/untrusted-pr-gate.yml
  - .ai-sdlc/untrusted-pr-gate.yaml
  - pipeline-cli/src/cli/ucvg.ts
  - pipeline-cli/src/pipeline/reviewer-runner.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the approval before each review comes from the operator's ruling of 2026-11-13 (AISDLC-1266: 100 US dollars a month, no spend without a maintainer action); DEC-0659 replaces the second half and keeps the amount. 2. Deleted: the approval itself, in a settings step after this task. 3. Simplified: the count comes from GitHub's own run history, no new store. 4. Accelerated: a review starts minutes after a push instead of when somebody notices. 5. Automated: only the start and the limit; the merge stays a person's decision (AISDLC-1758).

**Problem.** The job `sandbox-and-review` waits for an approval of the `ucvg-review` environment on every push. PR 3996 waited from 2026-12-25T01:33Z to 18:20Z.

**Change.** Decide whether a review may start in a step at the start of `sandbox-and-review`, before the key is in any step's environment, so that "Re-run failed jobs" decides again instead of reusing an old answer. It runs main's code only and reads the numbers from the GitHub Actions API (`actions: read`). `pull_requests` is empty for a fork run: match the head repository and branch as `verdict-writer.yml` does. A re-run keeps its old `created_at`, so count attempts by time, not runs by creation time, and count only attempts in which the reviewer step started; a refused attempt costs nothing.

- Limits live in `.ai-sdlc/untrusted-pr-gate.yaml` (read from main): `reviewBudget.usdPerDay: 10`, `reviewBudget.usdPerMonth: 100` and `reviewBudget.reviewsPerPrPerDay: 3`. This task names that file and this change.
- Each review reserves its highest possible cost: the model price times the largest allowed input (`maxDiffBytes` plus the prompt) and output for all three reviewers. The sum of the reservations of the last 24 hours, and of the calendar month, plus the new one must stay within the limits. Reviews that are running count.
- If a limit is reached, or the count cannot be read, the review does not start. The status says which limit, when it frees up, and that a maintainer can raise the limits in the file on main. There is no other override: a re-run is decided by the same limits, whoever starts it.
- Two runs that start together must not both pass on the last free place. A concurrency group alone is not enough: GitHub cancels an extra pending job, and the next decision may not see the reservation before it. Let each run count every earlier-started review job as reserved, with a fixed order between them.
- `statuses: write` moves out of the job that holds the key, into a job that never touches fork content. That job also posts a refusal and the existing "sandbox not available" status. A refusal skips `clean-room-sign` and is not reported as a failure by the watchdog job.
- Post the token use and the cost of each review in the job summary, next to the reservation.

Do not change the GitHub environment or its required reviewer here; that is a settings step once this has landed. Until then the approval still applies after the limit check.

## Acceptance Criteria

- [ ] #1 With the limits not reached, the review job starts after the safety checks with no input from a person, apart from the environment approval that is still configured.
- [ ] #2 The fourth review of one PR within 24 hours does not start, and the status names the limit and the time it frees up.
- [ ] #3 A review whose reservation would take the day over 10 or the month over 100 US dollars does not start.
- [ ] #4 When the run history cannot be read, no review starts (test).
- [ ] #5 Two decisions made at the same moment cannot both take the last place (test). A re-run of a failed job is decided again and counted (test).
- [ ] #6 A fork cannot change the limits, the count or the decision: all are read from main or from the GitHub API, and `fork-pr-safety.test.mjs` covers the new step; the job that holds the key has no write permission.
- [ ] #7 The job summary shows the reserved cost and the measured cost of each review.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0659, answered `capped-auto-review` by the operator on 2026-12-25.
- **Next.** AISDLC-1758 merges an approved fork PR; AISDLC-1759 tells the contributor where the PR stands.
- **Knowledge store.** `cli-context query "untrusted fork pull request review budget"`.
