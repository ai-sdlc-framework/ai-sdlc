---
id: AISDLC-1474
title: "cli-file and cli-decisions format the files they write with the repository's prettier before committing"
status: To Do
priority: medium
labels:
  - pipeline-cli
  - bug
dependencies: []
references:
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/cli/decisions.ts
  - .prettierignore
---

## Description

Reported by the ai-sdlc-enterprise planner (pipeline-cli 0.47.0, 2026-11-29): `cli-file task --pr` wrote `backlog/tasks/*.md` for ENT-7.1, ENT-7.2, ENT-9.1, ENT-10 (enterprise PRs #192-#195), and `cli-decisions answer --evidence --file --pr` wrote `.ai-sdlc/decisions/evidence/DEC-0011.json` (#200). All five failed `prettier --check .` and passed after `prettier --write` on that one file (also #190 earlier). Every filing or decision PR whose content is not already prettier-stable goes red on lint and needs a hand fix.

Confirmed on main: neither `pipeline-cli/src/cli/file.ts` nor `pipeline-cli/src/cli/decisions.ts` formats what it writes; nothing in the filing path calls prettier. This repo's `.prettierignore` covers only `.ai-sdlc/_decisions/events/`, so `backlog/tasks/` and `.ai-sdlc/decisions/evidence/` are checked here too (this repo's #3172, the DEC-0457 evidence PR, is red on Lint).

**Five-step review (requirements first).**
1. Question: the requirement is "a filing PR passes the repository's own format check without a hand edit". Task bodies are authored text, so "emit prettier-stable output" cannot be guaranteed by the writer; formatting after writing can.
2. Delete: the manual `prettier --write` step adopters now do.
3. Simplify: after writing and before committing, run the repository's own prettier (resolved from the repo's `node_modules`, with the repo's config and ignore file) with `--write` on exactly the files the command wrote. No prettier in the repo -> skip silently. Prettier failure -> keep the unformatted file, print a warning naming it, and still file.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [ ] #1 `cli-file task --pr` and every `cli-decisions ... --file --pr` path (add, answer, answer --evidence) run the repository's prettier `--write` on the files they wrote before the commit, using the repo's config and `.prettierignore`; a vitest fixture repo with prettier installed and an unformatted task body / evidence JSON yields a commit whose files pass `prettier --check`.
- [ ] #2 A repository without prettier files exactly as today (no error, no new dependency in pipeline-cli for adopters).
- [ ] #3 A prettier error does not block filing: the file is committed as written and a warning names it.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
