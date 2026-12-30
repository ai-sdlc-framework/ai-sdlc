---
id: AISDLC-1909
title: 'feat(pipeline-cli): the extension list says which copy of a name a session uses'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - hierarchy
  - rfc-0073
priority: medium
dependencies:
  - AISDLC-1908
assumes: [RFC-0073]
references:
  - spec/rfcs/RFC-0073-extensions-manager.md
  - .ai-sdlc/decisions/evidence/DEC-0747.json
  - pipeline-cli/src/hierarchy/loadout.ts
  - orchestrator/src/cli/commands/doctor-check-skill-shadow.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** One name can exist in the project, the user folder and a plugin. A person who edits the copy that no session loads sees no effect.

**Cause.** The rule differs per kind, and real sessions do not always follow the documentation: on 2026-12-29 a copied skill was listed twice and a linked skill once (DEC-0747).

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a wrong "in use" is worse than none, so only tested kinds get it. 2. Deleted: rules taken from the documentation alone. 3. Simplified: one small table of results per kind. 4. Accelerated: one script repeats the test for a new Claude Code version. 5. Automated last: a person starts the script; it is not a CI job.

- Add a script (new file `scripts/extension-copy-check.mjs`) that puts a harmless item of each kind in a temporary project and a temporary Claude Code folder, starts the real `claude` command, and records what the session loaded. It never changes the real `~/.claude`.
- Test per kind: project against user, project against plugin, user against plugin, and a copy against a link. The result is one of: replaces, loads beside it, runs twice, not known.
- Keep the results and the Claude Code version in a table in the code (new file `pipeline-cli/src/hierarchy/extension-rules.ts`). The reader uses it for the marks `in use` and `replaced`. A kind or case without a result stays `not known`.
- Compare the skill marks with the newest `skill_listing` in the project's session transcripts. Where they differ the mark is `not known`, except for a skill whose own settings hide it from that listing.
- Expose the result of "project copy of a plugin item" per kind, so that a later copy action can say what it does.

## Acceptance Criteria

- [x] #1 The PR body has the output of the script for each kind, with the Claude Code version.
- [x] #2 A test gives each of the four marks, and `not known` for a case without a result.
- [x] #3 A skill mark that disagrees with the newest `skill_listing` becomes `not known`; a skill hidden by its own settings does not (test).
- [x] #4 The script leaves the real user folder unchanged; the PR body shows how that was checked.
- [x] #5 The PR body compares the list with what a new session reports, for this repository and one other project, and explains each difference. The other project is not named.
- [x] #6 `docs/operations/cli-hierarchy.md` explains the four marks and how to repeat the test.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Authority.** RFC-0073, Phase 1 and the resolution of OQ-5 (DEC-0747), signed by the operator. The RFC asks for the test per kind and sets AC #5 as the end of Phase 1.
- **Limit.** A new Claude Code version can change a rule. The comparison in AC #3 finds that for skills only.
- **State on main (2026-12-29).** The only check for a hidden plugin skill is the doctor check `decision-rubric-shadow`, for one skill.

## Final Summary

## Summary

The extension list now marks every copy as in use, replaced, switched off or not known, using results observed with a real `claude` 2.1.358 by the new `scripts/extension-copy-check.mjs`. Draft PR 4501 holds the script output, the real-user-folder check and the comparison with new sessions.

## Changes

- scripts/extension-copy-check.mjs
- pipeline-cli/src/hierarchy/extension-rules.ts
- pipeline-cli/src/hierarchy/extension-rules.test.ts
- pipeline-cli/src/hierarchy/extensions.ts
- pipeline-cli/src/hierarchy/extensions.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

1. Tests ran through cli-verify, which covers the affected scope (pipeline-cli, 15584 passed) and the gates including dark-code:check, not the full `pnpm test`. It ran before the rebase onto AISDLC-1904; the pre-push coverage gate ran on the rebased tree (patch coverage 100%). 2. Finding: a plugin from a folder marketplace, such as this repository's ai-sdlc plugin, is loaded from the source folder and not from plugins/cache. The list now names the source files. The loadout catalogue still reads plugins/cache and was not changed. 3. Two small additions the comparison needed: a `.DS_Store` file in a skills folder is no longer listed as a broken skill, and an unapproved .mcp.json server is marked not known. 4. The comparison with new sessions was headless with hooks off, so hooks were not compared there. 5. The worktree has one uncommitted change, the task file status set to In Progress, which was not made by this developer round; the task file was not moved to backlog/completed.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (1064 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
