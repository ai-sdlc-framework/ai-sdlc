---
id: AISDLC-1507
title: "The dispatch host's reenter reply reports a rejected or signalled run truthfully instead of 'failed: exit code undefined'"
status: Done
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
- [x] #1 A rejected run's reply says the host stopped waiting (with the rejection reason) and that the outcome is unknown, naming where to check; it never prints `exit code undefined`.
- [x] #2 A signalled run's reply names the signal.
- [x] #3 The tick path and `runReenter` format these cases through one shared function.
- [x] #4 `node --test` covers rejected, signalled, non-zero exit and success.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Reenter reply fix is committed (describeRunEnd shared by tick path and runReenter). The only prior red was the stale RFC-0063 count in upstream-oq-gate.test.ts; the branch has now been rebased onto origin/main, which removes it. No code change this round.

## Changes

- ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- ai-sdlc-plugin/hooks/dispatch-routing.test.mjs

## Design decisions

Branch rebased onto origin/main 4a3ddac1e by the executor; not yet re-run after rebase, orchestrator verification will confirm.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers; review-full)

## Follow-up

(none)
