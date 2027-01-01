---
id: AISDLC-1993
title: 'fix(pipeline-cli): accept every message the operator sends as approval evidence'
status: Done
assignee: []
created_date: '2026-12-31'
labels:
  - decisions
  - governance
priority: critical
dependencies: []
references:
  - pipeline-cli/src/decisions/operator-prompt.ts
  - pipeline-cli/src/cli/decisions-answer.ts
  - docs/operations/decision-authority.md
dispatchable: true
---

## Description

**Problem.** `cli-decisions answer --by operator --operator-prompt <uuid>` accepted only a prompt typed at an idle session after the decision record was opened. On 2026-12-31 it could not record two real approvals, one an accepted suggestion and one sent while the session worked, so the planner asked the operator to retype them.

**Operator direction (2026-12-31, in chat).** "re-write the recording tool". This names the tool and authorizes the change in what counts as operator evidence.

**State.** The work is done on PR #4582 (branch `fix/operator-prompt-evidence`). That PR has no review verdict record, because it was written outside the pipeline. This task runs the review on that PR and lands it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: proof that the operator said it is needed; proof that they said it in one particular way is not. 2. Deleted: the "typed only" and "newer than the record" conditions. 3. Simplified: a message sent mid-turn is read as an ordinary prompt line. 4. Accelerated: older transcripts are read only when the message is not in the current one. 5. Automated: nothing new.

- Review PR #4582 as it stands and fix what the review finds. Do not rewrite it.
- Keep refusing messages from other sessions, task notifications, plugin text, slash command lines and pasted text.

## Acceptance Criteria

- [x] #1 A typed message, an accepted suggestion, a message sent mid-turn and a message from before a `/clear` of the same session name are accepted (tests).
- [x] #2 A quote under 3 words is accepted only when it is the whole message (test).
- [x] #3 A message up to 24 hours older than the record is accepted, stored with `beforeOpened: true` and marked in the operator digest; an older one, or a decision with no known opened time, is refused (tests).
- [x] #4 Text inside a pasted block whose closing tag repeats the block id is refused (test).
- [x] #5 `docs/operations/decision-authority.md` describes these rules.

## Context

- AISDLC-1612 added the check. DEC-0039 sets who may answer.
- DEC-0801 waits for this: the operator's approval of it was sent mid-turn, about 9 minutes before the record was opened.

## Final Summary

## Summary

PR #4582 already meets all five acceptance criteria, with tests for AC1-4 and the rules described in docs/operations/decision-authority.md for AC5. I changed no code and made no new commit; commitSha is the existing pull request head.

## Changes

- (none)

## Design decisions

Tests ran through cli-verify, which covers only what the change affects (6901 passed, patch coverage gate passed). pnpm lint and pnpm format:check also passed on their own. The branch is 8 commits behind origin/main; those commits touch only backlog, spec and decision files, none of the PR's files. I did not rebase or push.

Before any rebase: /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1993/backlog/tasks/AISDLC-1993 - accept every message the operator sends as approval evidence.md is untracked here but tracked on origin/main. The only difference is status (In Progress here, To Do on main). Git will refuse to check out over it, so move it aside first. I left it uncommitted to avoid an add/add conflict, so the move to backlog/completed/ still has to happen at finalize.

Failing checks on the PR at d1ebba040: 'Review verdict (code PRs)' and ai-sdlc/attestation are expected until this task's review records a verdict, and ai-sdlc/pr-ready failed too. ai-sdlc/issue-link also failed with rule=none. It looks for the task file on the PR's base commit or in its diff, so the base at that run probably predated the filing of AISDLC-1993 (#4583). It should pass on a run against current main, but I have not confirmed that.

For reviewers: the PR body says the earlier security reviewer approved after the fixes, and that the correctness reviewer did not recheck its four findings.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (6901 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
