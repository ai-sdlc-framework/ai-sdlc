---
id: AISDLC-1495
title: "cli-file warns when a filed task decision or RFC draft cites no knowledge entry"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - knowledge
  - rfc-0053
dependencies: []
references:
  - pipeline-cli/src/cli/file.ts
  - ai-sdlc-plugin/commands/planner.md
  - ai-sdlc-plugin/commands/rfc-init.md
  - ai-sdlc-plugin/skills/decision-rubric/SKILL.md
---

## Description

Requested by the ai-sdlc-enterprise planner (their DEC-0092). `pipeline-cli/src/cli/file.ts` has no knowledge-citation check. The planner command, the rfc-init command and the decision-rubric skill do not mention `cli-context`.

**Five-step review (requirements first).**
1. Question: the requirement is "a planner notices when it filed without consulting the store". A refusal would block filing whenever the store is empty or wrong, so this stays a warning.
2. Delete: no gate, no CI check, no new state.
3. Simplify: when the knowledge index holds at least one entry and the filed task file, decision summary or RFC draft cites no entry id, `cli-file` (and `cli-decisions add --file`) prints one warning line and exits as it would have.
4. Accelerate: the prompt text asks for a `## Context` section that cites entry ids, so the warning is rare.
5. Automate: the warning is printed on every filing. It never refuses.

## Acceptance Criteria
- [ ] #1 Filing with zero entry-id citations while the index holds entries prints one warning naming the file. Exit code and output are otherwise unchanged. Tests cover a warning, no warning when an id is cited, and no warning when the index is empty or missing.
- [ ] #2 The check never refuses, including when the index can't be read.
- [ ] #3 The prompt-rule text for the planner command, rfc-init and decision-rubric asks for a `## Context` section citing knowledge entry ids found with `cli-context`. Each rule is defined once in `ai-sdlc-plugin/hooks/lib/prompt-rules.js` and rendered there, never restated in prose.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
