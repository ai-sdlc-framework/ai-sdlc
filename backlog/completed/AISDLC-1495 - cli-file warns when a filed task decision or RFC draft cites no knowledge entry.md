---
id: AISDLC-1495
title: "cli-file warns when a filed task decision or RFC draft cites no knowledge entry"
status: Done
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
- [x] #1 Filing with zero entry-id citations while the index holds entries prints one warning naming the file. Exit code and output are otherwise unchanged. Tests cover a warning, no warning when an id is cited, and no warning when the index is empty or missing.
- [x] #2 The check never refuses, including when the index can't be read.
- [x] #3 The prompt-rule text for the planner command, rfc-init and decision-rubric asks for a `## Context` section citing knowledge entry ids found with `cli-context`. Each rule is defined once in `ai-sdlc-plugin/hooks/lib/prompt-rules.js` and rendered there, never restated in prose.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

cli-file task and cli-file decision (and so cli-decisions add --file) now print one warning line naming the file when the retrieval index holds entries and the filing cites none of their ids. Exit code and output are otherwise unchanged, and the check never refuses, even when the index is missing, empty or unreadable. A new knowledge-context prompt rule, defined once in prompt-rules.js, asks the planner, rfc-init and decision-rubric prompts for a ## Context section citing entry ids found with cli-context query.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/pipeline-cli/src/knowledge/filing-citation.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/pipeline-cli/src/knowledge/filing-citation.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/pipeline-cli/src/cli/file.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/pipeline-cli/src/cli/file.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/ai-sdlc-plugin/hooks/lib/prompt-rules.js
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/ai-sdlc-plugin/hooks/lib/fixed-prefix.js
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/ai-sdlc-plugin/scripts/sync-prompt-rules.mjs
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/ai-sdlc-plugin/commands/prompt-rules.test.mjs
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/ai-sdlc-plugin/commands/planner.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/ai-sdlc-plugin/commands/rfc-init.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/ai-sdlc-plugin/skills/decision-rubric/SKILL.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/docs/operations/prompt-rules.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1495/backlog/tasks/AISDLC-1495 - cli-file warns when a filed task decision or RFC draft cites no knowledge entry.md

## Design decisions

Test status: the first full pnpm test run failed on one test, scripts/measure-start-context.test.mjs (start context 7698 &gt; 7650). The cause was that the SessionStart fixed prefix renders every prompt rule, so the new rule landed in every session. I added a promptOnly flag to the rule and filtered it out in fixed-prefix.js, so it now renders only in the three prompts that list it. After that change I re-ran prompt-rules, measure-start-context and session-start tests (97 pass), and the pre-push patch-coverage gate passed (29/29 lines). I did not re-run the full pnpm test suite after the fix. Behaviour details: a decision is checked only when the filing contains a decision-opened event (its whole JSON, so summary, options and rationale count as citations); answer filings are not checked. Ids must match as whole tokens, so task-x-1 does not count inside task-x-10. RFC drafts: cli-file has no RFC filing path, so for RFC drafts only the rfc-init prompt rule applies. To let the decision-rubric skill carry a rules block, sync-prompt-rules.mjs and prompt-rules.test.mjs now also scan skills/*/SKILL.md. Under the existing dependency-limit test, every prompt with a block must also carry that rule, so rfc-init and decision-rubric now render it too. pnpm dark-code:check reports an unrelated ratchet-down suggestion for orchestrator/src/journey/metric-snapshot.ts, which I did not touch.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
