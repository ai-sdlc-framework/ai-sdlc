---
id: RFC-0073
title: Extensions manager, see and change what every agent session loads from the desktop app
status: Approved
lifecycle: Signed Off
author: 'Dominique Legault'
created: 2026-12-28
updated: 2026-12-29
targetSpecVersion: v1alpha1
requires: [RFC-0066]
assumes: []
runtimeEvidence: []
requiresDocs:
  - operator-runbook
deferredDocs: true
deferredDocsDeadline: 2027-03-31
---

# RFC-0073: Extensions manager, see and change what every agent session loads from the desktop app

**Status:** Signed Off, Engineering + Operator (v0.4, 2026-12-29). All five Open Questions answered by the planner (DEC-0743 to DEC-0747).
**Lifecycle:** Signed Off
**Author:** Dominique Legault
**Created:** 2026-12-28
**Updated:** 2026-12-29
**Target Spec Version:** v1alpha1
**Amends:** RFC-0066 (Non-Goals, "The app edits no files"; the closed write set of OQ-5)

## Summary

From the operator direction of 2026-12-28: manage plugins, agents, skills, commands, hooks,
rules and MCP servers in the desktop app.

What a session loads comes from several folders and files with different owners. This RFC adds
one list of all of it, with the source of each item, and four write routes chosen by that source.
Only a person may use the writes.

"Extension" here means something a Claude Code session loads. It is not the reviewer extension of
RFC-0038 or the gate extension of RFC-0039.

## Context

- Knowledge store: `cli-context query "extensions plugins mcp"` and `"desktop app writes"`
  returned no entries (2026-12-28). None to cite.
- Operator direction of 2026-12-28: project files change through a held draft pull request, as in
  DEC-0704; files under `~/.claude` are saved at once and the old version is kept; plugin files
  are read-only; only a person may use the writes, never an agent.
- DEC-0704 settled how a settings edit is saved: a held draft pull request plus a task that brings
  the review. Its tasks are AISDLC-1821 and 1822 (done) and 1823 to 1826 (open).

## Current state (surveyed 2026-12-28, main@ca7846294)

| Fact | Read in |
|---|---|
| RFC-0066 says "The app edits no files" and shows Settings read-only; DEC-0704 is not yet written into it | `RFC-0066`, Non-Goals and Proposal |
| The held draft route is decided and not built: AISDLC-1823 and 1824 are To Do. As written they cover the known configuration files, one per save | `backlog/tasks/`, `control-service/src/config-files.ts` |
| Plugins and MCP servers are already listed for the per-role loadout, which stores on or off per role. It does not cover the other five kinds | `pipeline-cli/src/hierarchy/loadout.ts` |
| MCP server definitions never reach the app, because they can hold credentials | `pipeline-cli/src/hierarchy/loadout-view.ts` |
| No general lister for agents, skills, commands, hooks or rules was found, and no code runs `claude plugin` or `claude mcp` | search of the repository |
| One write to a user file exists: the transcript retention setting. Its file replacement is atomic and keeps mode and symlinks, but is private to that module | `pipeline-cli/src/hierarchy/transcripts-write.ts` |
| No helper keeps a version per save, or detects that a file changed since it was read | search of the repository |
| The service has one bearer token. Whoever holds it is recorded as the operator, so the service cannot tell a person from an agent | `control-service/src/auth.ts`, `writes.ts` |
| The hook rule against service calls covers executors only, and matches text | `ai-sdlc-plugin/hooks/lib/role-tool-policy.js` |
| `.mcp.json` is ignored by git in this repository, so a pull request cannot carry it | `.gitignore` |

## Goals

1. List every item a session of this project can load, with its kind, source and file.
2. Read any item without leaving the app, with credentials removed.
3. Change an item through the one route that fits its source, and see that route before saving.
4. Undo a change to a user file from the app.
5. Keep every write out of reach of agents, as far as the machine allows, and state the limit.

## Non-Goals

- A marketplace, ratings or recommendations.
- Writing extensions with a model.
- Editing plugin files in place. An update would silently discard the edit.
- Replacing the loadout. Which role loads a plugin or server stays there; the detail links to it.
- Codex extensions. RFC-0074 decides that format first.

## Proposal

### Five-step review (requirements first)

1. **Question the requirement.** Two needs are mixed: "what does this session load, and from
   where" and "change it". The first has no answer today and is useful alone, so it ships first.
2. **Delete.** No second store of extensions and no copy of their content. No own installer: the
   `claude` commands do that.
3. **Simplify.** The source of an item decides its route. Nobody chooses how to save.
4. **Accelerate.** Widen AISDLC-1823 instead of building a second pull request route.
5. **Automate last.** Update checks run when asked, not on a timer.

### Sources and routes

| Source | Example | Read | Change |
|---|---|---|---|
| Project, tracked by git | `.claude/agents/x.md`, `CLAUDE.md` | yes | held draft pull request with the exact edit, and a task that brings the review (DEC-0704) |
| Project, ignored by git | `.mcp.json` here | yes, without values | none in the app (OQ-2) |
| User | `~/.claude/skills/x/SKILL.md` | yes | saved at once; the old version is kept |
| Plugin | the ai-sdlc plugin | yes | none. "Copy to this project" uses the project route |
| Installation of a plugin or MCP server | `claude plugin update`, `claude mcp remove` | yes | remove and update only: the service runs the `claude` command with fixed arguments and shows its output. To install, the app shows the command to copy (OQ-4) |

A change applies to sessions started after it. The app says so, and offers the existing restart.

### Kinds

- **Agents, commands, rules** are one Markdown file each. **Skills** are folders, so a save can
  carry several files, and a removal takes the folder.
- **Hooks** are entries in a settings file or a plugin manifest, often with a script beside them.
  The edit changes one entry and leaves the rest of the file as it was.
- **MCP servers** show their name, transport, command and the names of their variables. Values are
  never sent to the app, which keeps the rule of the loadout. A new value can be typed in and is
  not shown again.
- **Plugins** show version, source and contents. The ai-sdlc plugin is locked, as in the loadout.

**Copy to this project** must say what it does. A project copy may replace the plugin's item, sit
beside it under another name, or, for a hook, run a second time. Phase 1 tests this per kind
against the real CLI, and the button is offered only for kinds where the result is known.

### Saving a user file

1. The app sends the edit with the hash of the text it was based on.
2. The service refuses when the file has changed since, and shows the difference.
3. It checks the syntax for the kind, stores the old version, then replaces the file atomically.
4. History lists the kept versions, and restore is itself a save.

Paths are resolved through symlinks and must stay inside the folders of the known kinds. The
service takes a kind and an item id, never a path. An item whose real place is outside `~/.claude` is
read-only (OQ-3).

### Only a person writes

Each write needs a confirmation in the app that shows the exact change. The new calls are refused
to every Claude session by the hook rule, with or without a role, and each write is logged and listed
(OQ-1).

This is a guardrail and not a wall. An agent runs as the same user as the person, so one with a
shell can already edit `~/.claude` or run `claude plugin install` without the app. The writes
here must not make that easier. OQ-1 asks how much further to go.

### Screen

One **Extensions** entry between Worktrees and Settings, as in the planner's mockup of 2026-12-28:
a list with a filter per kind and by name or source, and a detail with the text, the source, the
route and "Loaded by". The mockup does not show the editor, the add flow, the difference, the
confirmation, the history or errors. The operator approves a complete mockup before Phase 2.

## Implementation plan

| Phase | Work | Depends on |
|---|---|---|
| 1. List and read | one reader for all seven kinds, extending the loadout catalogue; `extensions.list` and `extensions.show`; the view; the copy test per kind | approved mockup of the list and detail |
| 2. User files | versioned save, history, restore and delete; the hook rule for every Claude session; the log and list of writes | Phase 1, OQ-1, OQ-3, approved mockup |
| 3. Project files | widen the route of AISDLC-1823 to several files, new files and removals; "Copy to this project" | AISDLC-1823, 1824, Phase 1 |
| 4. Remove and update | `claude plugin` and `claude mcp` with fixed arguments; the install command to copy; what an update added | Phase 2, OQ-4 |

Phase 1 is done when the list matches what a new session reports as loaded, for this repository
and for one other project.

## Security

- A plugin, hook or MCP server is code that runs as the user. The app does not install one,
  because for most plugins it cannot list their hooks and servers first (OQ-4).
- Hooks are the guards of this framework. Removing or editing one that comes from ai-sdlc is not
  offered. A project hook changes only through review.
- Text from an extension is untrusted. The app shows it as text and never renders its HTML.
- All new routes go through the security reviewer.

## Open Questions

### OQ-1: How a write proves that a person made it

Open: (a) confirmation in the app, plus the hook rule for every agent role, plus the log; (b) also
an operating-system prompt, such as Touch ID, for each write; (c) a second credential that only the
desktop app holds. Author's leaning: (a). An agent with a shell can edit the same files directly,
so (b) and (c) cost the person effort without closing that path.

**Resolution (2026-12-28, planner; DEC-0743, ledger
`.ai-sdlc/decisions/evidence/DEC-0743.json`):** **Option (c) of the record.** A write needs a
confirmation in the app, is logged and listed, and is refused to every Claude session, also one
without a role or roster. A rule per agent role would let sessions pass when no roster exists. The
strongest case against it: it proves nothing: an agent can hide the call in a script, and only a
system prompt such as Touch ID shows that a person was there. It survives because such an agent
can already change the same files from a shell; the result is a refusal and a visible log, not a
guarantee. Provisional: until the security reviewer has checked the wider rule.

### OQ-2: Project files that git ignores

Open: (a) treat them like user files: saved at once, old version kept; (b) read-only in the app;
(c) ask the person to track the file first. Author's leaning: (a), because the file belongs to this
machine and no pull request can carry it. The app says that nobody else gets the change.

**Resolution (2026-12-28, planner; DEC-0744, ledger
`.ai-sdlc/decisions/evidence/DEC-0744.json`):** **Option (b) of the record.** Project files that
git ignores are read-only in the app, with the path, the reason and a button that opens the
project in the editor. They can start servers and hooks, and no reviewer would see the change. The
strongest case against it: the app then cannot change this project's MCP servers, because
.mcp.json is ignored here. It survives because these files last changed weeks ago, and saving at
once would let one service call start new code without a review. Provisional: until the security
reviewer has checked the Phase 1 pull request.

### OQ-3: Where old versions are kept, and for how long

Open: (a) `~/.ai-sdlc/extensions/history/`, mode 0600, the last 20 versions per file; (b) beside
the file; (c) without a limit. Author's leaning: (a). A copy beside a skill or agent could itself
be loaded. The number 20 is a proposal, not a measurement.

**Resolution (2026-12-28, planner; DEC-0745, ledger
`.ai-sdlc/decisions/evidence/DEC-0745.json`):** **Option (d) of the record.** Old versions go to
~/.ai-sdlc/extensions/history, readable only by the user: the last 20 per item, plus the version
from before the app's first save, which is never dropped. An item whose real place is outside
~/.claude is read-only. The strongest case against it: the first version may be the one with a
password in it, and it is kept for good. It survives because 20 small saves would otherwise push
out the text from before the app was used, and a delete-history button removes a password.
Provisional: until the security reviewer has checked the folder mode and the hidden values.

### OQ-4: Which sources a plugin or server may be installed from

Open: (a) any source the `claude` command accepts, with the confirmation; (b) only marketplaces
already configured on the machine; (c) no install from the app, only remove and update. Author's
leaning: (b) first. Adding a marketplace is the moment of trust, and it stays in the terminal.

**Resolution (2026-12-28, planner; DEC-0746, ledger
`.ai-sdlc/decisions/evidence/DEC-0746.json`):** **Option (c) of the record.** The app removes and
updates plugins and removes MCP servers, but does not install: it shows the install command to
copy. For most plugins it cannot show what they contain before the install. The strongest case
against it: a manager that cannot install feels unfinished, and an update also brings code nobody
saw first. It survives because copying a command costs seconds, an update comes from a source the
person already chose, and the service gets no call that adds a source. Provisional: until the
security reviewer has checked both calls.

### OQ-5: Items that share a name

Open: (a) show every item and mark which one a session uses; (b) show only the one in use.
Author's leaning: (a). A user copy has hidden a plugin skill in practice, and the doctor check for
it covers one skill only.

**Resolution (2026-12-28, planner; DEC-0747, ledger
`.ai-sdlc/decisions/evidence/DEC-0747.json`):** **Option (c) of the record.** The list shows every
copy with one of four marks: in use, replaced, switched off, not known. Real sessions show that a
copied skill and a linked skill behave differently, so the app says 'in use' only for a kind whose
rule Phase 1 tested. The strongest case against it: the mark 'not known' looks unfinished. It
survives because a wrong 'in use' would send a person to edit a file that no session loads. The
operator approves the marks in the Phase 1 mockup.

## Alternatives considered

- **Open the file in the person's editor.** Cheap, and still useful as a link. It gives no overview,
  no history and no review route.
- **Every change through a pull request.** User files are in no repository.
- **Save project files at once.** Overruled by DEC-0704: a merged change needs a review.
- **An own installer.** It would copy the behavior of the `claude` commands and drift from it.

## What would prove this wrong

- The list differs from what a session loads, because the CLI's rules changed. Then the list must
  come from the CLI itself.
- People open the list and never save. Then phases 3 and 4 are not needed.

## References

RFC-0038, RFC-0039, RFC-0066 (Non-Goals, OQ-5), RFC-0074, DEC-0482, DEC-0493, DEC-0704,
AISDLC-1740, AISDLC-1815, AISDLC-1821, AISDLC-1822, AISDLC-1823, AISDLC-1824.

## Sign-Off

- [x] Engineering (Dominique Legault), 2026-12-29 (on the operator's instruction of 2026-12-28, repeated on 2026-12-29; answers marked provisional stay provisional)
- [x] Operator (Dominique Legault), 2026-12-29 (on the operator's instruction of 2026-12-28, repeated on 2026-12-29; answers marked provisional stay provisional)

## Revision History

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-12-28 | First draft, from the operator direction of 2026-12-28. |
| 0.2 | 2026-12-28 | Open Questions answered by the planner; plan and tables follow the answers. |
| 0.3 | 2026-12-29 | Draft to Ready for Review. |
| 0.4 | 2026-12-29 | Signed off by Engineering and Operator. The runbook is deferred to 2027-03-31. |
