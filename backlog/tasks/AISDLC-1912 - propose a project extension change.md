---
id: AISDLC-1912
title: 'feat(control-service): a change to a project extension becomes a held draft pull request'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - control-service
  - control-contract
  - governance
  - rfc-0073
priority: medium
dependencies:
  - AISDLC-1823
  - AISDLC-1824
  - AISDLC-1908
  - AISDLC-1909
  - AISDLC-1911
assumes: [RFC-0073, RFC-0066]
references:
  - spec/rfcs/RFC-0073-extensions-manager.md
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/hierarchy/pr-hold.ts
  - control-contract/src/calls.ts
  - control-contract/src/version.ts
  - control-service/src/writes.ts
  - control-service/src/writes.test.ts
  - docs/operations/control-service-runbook.md
---

## Description

**Problem.** A project agent, skill, command, rule or hook cannot be changed from the app. A plugin item cannot be copied into the project.

**Cause.** The route of AISDLC-1823 and AISDLC-1824 takes one known settings file per save. A skill has several files, and an extension can be new or removed.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a project change needs a review (DEC-0704), and extensions are no exception. 2. Deleted: a second pull request route. 3. Simplified: the function of AISDLC-1823 takes a list of file changes, and a settings save is a list of one. 4. Accelerated: a skill with several files is one pull request. 5. Automated: the review starts as it does for a settings change.

- Widen the function of AISDLC-1823 to several files, new files and removals in one commit. Each changed or removed file carries its blob sha on main. One outdated sha refuses the whole change.
- Add the write call `extensions.propose`, with a kind, an item id and one of: edit, add, remove, or copy a plugin item. It takes no path from the caller. The service works out the files and keeps them inside the project folders of the known kinds.
- Check the syntax for the kind before anything is pushed. A hook edit changes one entry and leaves every other byte of the settings file as it was.
- Copy is accepted only for a kind whose result AISDLC-1909 has tested, and only from a plugin.
- Refuse: a user file, a plugin file, a file that git ignores, a hook that comes from ai-sdlc, and an MCP server. Refuse an item in which the reader hid a credential, or a new text in which `redactSecrets` finds one, so that neither a mask nor a credential is pushed.
- A change above the request limit is refused with a clear message.
- Record each call with time, author, kind, item and pull request number, never the text, in a file of mode 0600 under `~/.ai-sdlc/extensions/`. Add a bounded read call for the last records.

**Not in this task.** User files, their history, and removing or updating a plugin or MCP server.

## Acceptance Criteria

- [ ] #1 An edit of a skill with two files, a new agent and a removed skill folder each give one commit, one held draft and one review task (test).
- [ ] #2 One outdated blob sha refuses the whole change, with nothing pushed (test).
- [ ] #3 Every refusal in the Fix section has a test that shows nothing was pushed.
- [ ] #4 A hook edit leaves the other bytes of the settings file unchanged (test).
- [ ] #5 A path, a symlink out of the project and an id with `..` are refused (test).
- [ ] #6 A settings save behaves as before; the tests of AISDLC-1823 and AISDLC-1824 pass without changed expectations.
- [ ] #7 The hook rule of AISDLC-1911 refuses `extensions.propose` to a Claude session with and without a roster (test).
- [ ] #8 Each call leaves one record without the text, and the read call returns it (test).
- [ ] #9 The main checkout has no changed file after a call (test).
- [ ] #10 The contract version and the runbook name the new calls.
- [ ] #11 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Authority.** RFC-0073, Phase 3, signed by the operator; DEC-0704 (held draft pull request plus a task that brings the review).
- **Pending review.** DEC-0743 is provisional until the security reviewer has checked the hook rule. AISDLC-1911 brings that check, so do not start this task before it has landed with that reviewer's approval. This call needs the security reviewer too.
- **Left out, because the RFC does not say.** How a value typed for an MCP server in a tracked file stays out of a pull request. MCP servers are therefore refused here.
