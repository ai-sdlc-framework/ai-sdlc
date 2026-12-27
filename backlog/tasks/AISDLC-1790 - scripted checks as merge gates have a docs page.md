---
id: AISDLC-1790
title: 'docs: scripted checks as merge gates have a docs page'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - docs
  - rfc-0038
priority: medium
dependencies: []
assumes:
  - RFC-0038
references:
  - docs/operations/init.md
  - pipeline-cli/src/steps/verification-config.ts
  - pipeline-cli/src/steps/verify-defaults.ts
---

## Description

**Problem.** DEC-0669 took the subprocess plugin path out of version 1 of RFC-0038. A scripted check now runs as a verification command or as a required CI check, "and a page documents both". No such page exists. `docs/operations/init.md` lists the four keys of `.ai-sdlc/verification.yaml`, and does not say how to make a script block a merge.

It also does not say what happens with a broken file. `loadVerification` in `steps/verification-config.ts` catches a read or parse error and returns the `pnpm` defaults. `resolveVerification` returns the same defaults when `verification` is not a mapping. A project's own command then stops running, and nothing says so.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: DEC-0669 names the page as part of the answer. 2. Deleted: the plugin interface, already dropped by DEC-0669. 3. Simplified: one page that uses the two mechanisms that exist. 4. Accelerated: nothing. 5. Automated: nothing.

Add `docs/operations/scripted-checks.md` and link it from `init.md`. It says:

- **Verification command.** Only the keys `build`, `test`, `lint` and `format` are read. A script runs as part of one of these commands; another key is ignored. A present block runs only the keys it lists.
- **Broken file.** A missing, unreadable or unparsable file, or a `verification` value that is not a mapping, gives the `pnpm` defaults.
- **Required CI check.** A rule that must not vanish belongs in a required CI check. The page shows how to add one and make it block the merge.
- **Which to choose.** The verification command gives early feedback inside the pipeline. The CI check is the one that holds.
- **Exit codes.** By convention 0 means the check passed, 1 means a rule was broken and 2 means the check itself broke (DEC-0672). Every non-zero code blocks. A script must exit non-zero on any error, because a crash that exits 0 looks like a pass.
- **Dependency graph.** A script that needs it runs `cli-deps` (`frontier` or `snapshot`) itself (DEC-0670). Fetch first: the backlog in a worktree can be older than main. `cli-deps` prints no labels, so a label rule reads the task files.

The page describes current behaviour. It changes no code.

## Acceptance Criteria

- [ ] #1 The page exists and `init.md` links to it.
- [ ] #2 It states the fallback to the defaults and says that a rule that must not vanish belongs in a required CI check.
- [ ] #3 It states which keys are read and that a present block skips omitted keys.
- [ ] #4 Its CI example names how the check becomes required for merge.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
- [ ] #6 It states the exit code convention and that a script must exit non-zero on any error.
- [ ] #7 It says how a script reads the dependency graph with `cli-deps`, and names the stale backlog and missing labels limits.

## Context

- **Origin.** DEC-0669 (answered 2026-12-26) relies on this page, and so do DEC-0670 and DEC-0672. The operator asked on 2026-12-26 that recommended fixes are filed without waiting for a reply.
- **Related.** RFC-0038 open question 5, AISDLC-1263, AISDLC-1785.
- **Control.** Documentation only. It weakens no check.
