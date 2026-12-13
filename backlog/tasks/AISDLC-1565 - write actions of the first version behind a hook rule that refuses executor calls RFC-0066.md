---
id: AISDLC-1565
title: 'write actions of the first version, behind a hook rule that refuses executor calls (RFC-0066 phase 5)'
status: To Do
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-5
  - control-service
  - desktop-app
  - security
  - hooks
dependencies:
  - AISDLC-1555
  - AISDLC-1561
  - AISDLC-1563
  - AISDLC-1564
  - AISDLC-1591
  - AISDLC-1600
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - ai-sdlc-plugin/hooks/enforce-role-tools.js
  - ai-sdlc-plugin/hooks/lib/role-tool-policy.js
  - ai-sdlc-plugin/hooks/lib/hierarchy-role.js
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/hierarchy/attach.ts
  - docs/operations/cli-hierarchy.md
priority: high
dispatchable: false
---

## Description

RFC-0066 OQ-5 (DEC-0482, confirmed in DEC-0493): the closed set of write actions, and the rule that comes first: "Before the answer call ships, a hook rule refuses calls to the service's write routes from an executor session."

**Order inside this task.** The hook rule and its tests are the first commit. No write call is added to the contract in a commit that precedes it.

**Scope.**

- **Hook rule.** An entry in `DEFAULT_ROLE_BLOCKED_TOOLS.executor` (`ai-sdlc-plugin/hooks/lib/role-tool-policy.js`, enforced by `enforce-role-tools.js`) that refuses an executor session's attempt to reach the service's write calls or to read the service's token file. Run the rule against real tool-call payloads before adopting it: at least one that must be refused (a shell command that reads the token file; one that opens a connection to the service's address) and the executor's ordinary commands from a recent session log, none of which may be refused. Put both runs in the PR body.
- **Second line, in the service.** The token is the service's only credential, so the hook rule is what keeps an executor out; state this in the docs. The service also records, for every write, who made it: the local operator, through the same records the CLI writes.
- **Write calls**, each calling the existing function and adding no path the CLI lacks:
  - answer a decision, through the function of AISDLC-1555 (same ledger and rationale requirements; a refusal reaches the app with its reason);
  - `up`, `down` and `restart` of a project's hierarchy;
  - `hold` (with a reason) and `resume`;
  - two local launches that change no state: open a worktree in the editor, open a session in a terminal outside the app. Both take an entry of the worktree list or the roster, never a path or a command from the client, and start a fixed program with a fixed argument list.
- **`./hierarchy` write exports.** `up`, `down`, `restart`, `hold`, `resume` are exported from the seam as functions the CLI also calls.
- **App.** The answer form in Decisions (shows the ledger, requires the rationale); start, stop and restart in Settings; hold and resume; the two buttons in Worktrees and Sessions. Each destructive action (`down`, `restart`) asks for confirmation. A refused write shows the reason.

Not built (RFC: not decided): sending a PR back for another round, editing settings, creating or editing a task, closing or merging anything. The contract gets no call for them.

## Acceptance Criteria

- [ ] #1 The hook rule exists and is tested: an executor-role payload that reads the token file or connects to the service is refused; the same payloads under the planner and dispatch roles are not refused by this rule. The PR body shows the run against real payloads described in Scope, with zero refusals of ordinary executor commands.
- [ ] #2 The commit that adds the hook rule precedes every commit that adds a write call (the PR body names the commits).
- [ ] #3 Answering through the service appends the same event as `cli-decisions answer` for the same input, and is refused with the same reasons (no rationale, no passing ledger, a record the catalog refuses).
- [ ] #4 `up`, `down`, `restart`, `hold` and `resume` through the service call the same functions as the CLI (tests with the functions stubbed assert the arguments) and write the same records.
- [ ] #5 Each launch call refuses a target that is not an entry of the project's worktree list or roster, and starts a program whose argument list contains no text supplied by the client other than that entry's own path or name (tests).
- [ ] #6 The set of write calls in the contract is exactly the set in Scope: a test enumerates the contract's calls marked as writes and compares them with a fixed list.
- [ ] #7 App tests: the answer form cannot be submitted without a rationale; `down` and `restart` need a confirmation; a refused write shows its reason.
- [ ] #8 `docs/operations/cli-hierarchy.md` documents the write set, the hook rule and what the rule does not cover.
- [ ] #9 The PR is reviewed by the security reviewer.

## Context

- **Design system first (operator, 2026-12-13).** Waits for AISDLC-1600 so its UI uses the design system components.
- **Held for the mockup walkthrough (operator, 2026-12-13).** `dispatchable: false` until the planner and operator walk through an artifact mockup of the app built from the AISDLC-1600 gallery export; the planner updates this task with the outcome and releases it.

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "1. Library seams" (write calls), section "2" (Writes, Access), OQ-5, Implementation Plan phase 5.
- **Decisions.** DEC-0482 (closed write set, the CLI's evidence check kept, hook rule first), confirmed by the operator in DEC-0493. RFC-0035: a decision is answered only through the catalog's checks.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
