---
id: AISDLC-1676
title: 'fix(hooks): a refused write to a Claude Code memory folder names the memory folder the session is allowed to use'
status: In Progress
assignee: []
created_date: '2026-12-20'
labels:
  - fix
  - hooks
priority: medium
dependencies: []
references:
  - ai-sdlc-plugin/hooks/enforce-blocked-actions.js
  - ai-sdlc-plugin/hooks/enforce-blocked-actions.test.mjs
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: `ai-sdlc-plugin/hooks/enforce-blocked-actions.js` (around lines 706-718) denies any write outside the project root with a message about `permittedExternalPaths`. This repository's `.claude/settings.local.json` sets `autoMemoryDirectory: ".claude/memory"`, but the session prompt told the planner to write memories to `~/.claude/projects/<slug>/memory/`. The hook refused that write, and its message pointed at task frontmatter, so on 2026-12-20 the planner concluded that memory writes were blocked altogether and did not save a standing operator ruling. 2. Deleted: nothing. 3. Simplified: change only the message, not what is permitted. When the refused path is a Claude Code memory location (under `~/.claude/projects/*/memory/`, or a path ending in a `memory/` folder of a `.claude` directory), the refusal names the allowed memory folder: "write memories to <absolute path> and index them in its MEMORY.md". Resolve the folder from Claude Code's `autoMemoryDirectory` setting, using the precedence Claude Code uses: `.claude/settings.local.json`, then `.claude/settings.json`, then `~/.claude/settings.json`. A relative value resolves against the project root. If no setting is found, name the default memory folder the hook allows, or say that none is allowed. 4. Accelerated: none. 5. Automated: none.

Do not loosen what the hook permits.

## Context

- Knowledge store: `cli-context query "hook refused write memory folder"` returned no entries on 2026-12-20.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A `node --test` case: with `autoMemoryDirectory` set to an absolute path, a refused write under `~/.claude/projects/<slug>/memory/` is denied with a message naming that path and its MEMORY.md.
- [ ] #2 A `node --test` case: a relative `autoMemoryDirectory` (for example `.claude/memory`) is named in the message as the absolute path under the project root, and the local settings file wins over the project and user settings.
- [ ] #3 A `node --test` case: with no `autoMemoryDirectory` in any settings file, the message names the default memory folder the hook allows, or says none is allowed.
- [ ] #4 The refusal for a non-memory path outside the project root is unchanged (existing tests pass unmodified), and no write the hook denied before is now allowed.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->
