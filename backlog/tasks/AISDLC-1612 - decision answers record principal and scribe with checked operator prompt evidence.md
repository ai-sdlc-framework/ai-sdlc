---
id: AISDLC-1612
title: 'fix(decisions): an answer records who decided and who wrote it, and an operator answer written by a session cites a checked operator prompt'
status: In Progress
assignee: []
created_date: '2026-12-14'
labels:
  - governance
  - decisions
priority: medium
dependencies: []
references:
  - pipeline-cli/src/decisions/answer-authority.ts
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/decisions/escalation-chain.ts
  - pipeline-cli/src/decisions/decision-record.ts
  - pipeline-cli/src/decisions/projection.ts
  - pipeline-cli/src/decisions/operator-digest.ts
  - docs/operations/decision-authority.md
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: AISDLC-1576 (#3509, 2026-12-12) made answers reversible by authority and capped a claimed `--by` at the caller's verified roster identity, so a session cannot write `--by operator` and overrule the operator. The requirement stands, but `by` holds two facts in one free-text string: whose decision it is (the principal) and which process wrote it (the scribe). Authority is read from the string's shape (`answerAuthority`: `operator` or an email is 2, a name containing `planner` is 1, else 0). An operator decision typed into the planner session is therefore recordable only at planner rank, and the only operator path is "a caller outside the roster", which is an assumption (a cron job or an unrostered Claude session also passes), not proof of a person. 2. Deleted: no new hook and no new ledger. Claude Code already writes every prompt to the session transcript and tags a typed one with `origin.kind: "human"`, `promptSource: "typed"`, `turnOrigin: "human"`; task notifications carry `origin.kind: "task-notification"`, `promptSource: "system"`, and injected reminders carry `isMeta: true`. The check reads that record. 3. Simplified: one optional pair of flags on `answer` and one field on the answered event. 4. Accelerated: the operator no longer has to leave the session and retype an answer at a terminal. 5. Automated: the CLI checks the quote against the transcript; no judgment.

**Observed 2026-12-14.** The operator answered three class (c) items for the planned desktop install and update RFC in the planner session (Apple Developer ID deferred, npm trusted publishers, update-key backup). `cli-decisions answer DEC-0506 opt-adhoc --by operator` from the planner was refused: "claims operator authority but the calling session is verified as planner only". DEC-0506 to DEC-0508 stayed unanswered.

**Scope.**

1. **Principal and scribe.** The answered event gains `recordedBy` (the verified caller identity from `lookupCaller`: the roster session name, or `terminal` for a caller outside the roster) next to `by` (the principal). `answerAuthority` keeps reading the principal; `projection.ts` and `decision-record.ts` carry `recordedBy`; `cli-decisions show` and the operator digest print "chose X (by <principal>, recorded by <scribe>)" when they differ.
2. **Delegated operator answer.** `cli-decisions answer <id> <opt> --by operator --operator-prompt <uuid> --quote "<text>"`, run from a roster session, is accepted at operator rank only when all of these hold; otherwise it is refused with the failing condition named:
   - the transcript of the calling session (resolved from the session id the CLI can read; the developer confirms the mechanism and documents it) has a line with `uuid == <uuid>`, `type: "user"`, `origin.kind: "human"` and `promptSource: "typed"`, and no `isMeta: true`;
   - its `message.content`, with every `<system-reminder>`, `<task-notification>` and `<pasted_content>` block removed, contains `<text>` (whitespace-normalised, at least 3 words);
   - the prompt is newer than the decision's `opened` event.
   The event stores `operatorPrompt: { uuid, sessionId, timestamp, quote }`. Without these flags the AISDLC-1576 cap is unchanged.
3. **Docs.** `docs/operations/decision-authority.md` gains one short section defining principal, scribe and delegation evidence, what each check proves, and what it does not: a process with shell access could forge a transcript line; the check raises the bar from typing a string to tampering with a harness-owned file, and the digest shows the quote so the operator sees every answer made in their name.

**Out of scope (report in the PR body, do not change).** No gate requires a class (c) decision to be answered at operator rank today; "outside the roster = operator" stays as it is.

## Acceptance Criteria

- [ ] #1 A planner-session answer with `--by operator --operator-prompt <uuid> --quote <text>` against a fixture transcript whose line is a typed human prompt containing the quote is recorded at operator rank, with `recordedBy` = the planner session name and `operatorPrompt` stored.
- [ ] #2 Refused, each with its own message: uuid not found; line with `origin.kind: "task-notification"`; line with `isMeta: true`; quote found only inside a `<system-reminder>`, `<task-notification>` or `<pasted_content>` block; quote not present; prompt older than the decision's opened event; a quote under 3 words.
- [ ] #3 `--by operator` from a roster session without `--operator-prompt` is still refused exactly as today (AISDLC-1576 tests unchanged and passing).
- [ ] #4 Every new answered event carries `recordedBy`; events without it (older records) project unchanged; `show` and the digest print the scribe when it differs from the principal.
- [ ] #5 The decision-authority page section exists and states what the check does not prove.

## Context

- **Knowledge store.** `cli-context query` for "operator authority answer", "decision catalog answeredBy", "roster identity verified caller" and "UserPromptSubmit hook" returned no entries on 2026-12-14.
- **Operator direction (2026-12-14, planner session):** after the planner laid out principal, scribe and delegation evidence, the operator said "file it".
- **Transcript fields** observed on 2026-12-14 in the planner session transcript: typed prompts `{"origin":{"kind":"human"},"promptSource":"typed","turnOrigin":"human"}`; task notifications `{"origin":{"kind":"task-notification","producer":"session-task"},"promptSource":"system","turnOrigin":"task_notification"}`; injected reminders `isMeta: true`. The developer re-checks these against the current Claude Code version and pins them in fixtures.
- **Records:** AISDLC-1576 (#3509), DEC-0039 (authority from the repository), DEC-0506 to DEC-0508 (the answers that hit the cap).
