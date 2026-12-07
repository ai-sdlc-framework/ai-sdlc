---
id: AISDLC-1507
title: "The dispatch host's reenter reply reports a rejected or signalled run truthfully instead of 'failed: exit code undefined'"
status: In Progress
priority: medium
labels:
  - ai-sdlc-plugin
  - hierarchy
  - fix
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
---

## Description

Reported by the arcana-website planner (friction report item 8): a `reenter` sent to the dispatch session works, but the reply says `reenter <pr> failed: exit code undefined`.

AISDLC-1479 made `runCli` (`ai-sdlc-plugin/hooks/hierarchy/dispatch.ts:~215-238`) return `rejected` when the host `runProcess` itself rejects (a timeout or kill) and `signal` when the child was signalled, and used them in the tick path only (`~518-525`). `runReenter` (`~795-805`) still builds `err || last || \`exit code ${String(r.code)}\``, so a rejected run (`code: undefined`, empty stdout/stderr) prints `exit code undefined`, and the reply says `failed` even when the child CLI went on to finish. AISDLC-1498 (#3281) fixed lost replies, not this text.

**Five-step review (requirements first).**
1. Question: the requirement is that the reply tells the planner what actually happened to its request. A host rejection is "the host stopped waiting", not "reenter failed".
2. Delete: the `exit code undefined` fallback.
3. Simplify: reuse the same rejected/signal wording the tick path uses (one helper for both), and when the run was rejected, say the outcome is unknown and name how to check it (the PR's landing record / `cli-hierarchy status`).
4. Accelerate: none.
5. Automate: `node --test` cases for rejected, signalled, non-zero and success runs.

## Context

No knowledge entries matched (`cli-context query "reenter reply exit code"`). Related: AISDLC-1479 (rejected field), AISDLC-1498 (reenter replies).

## Acceptance Criteria
- [ ] #1 A rejected run's reply says the host stopped waiting (with the rejection reason) and that the outcome is unknown, naming where to check; it never prints `exit code undefined`.
- [ ] #2 A signalled run's reply names the signal.
- [ ] #3 The tick path and `runReenter` format these cases through one shared function.
- [ ] #4 `node --test` covers rejected, signalled, non-zero exit and success.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
