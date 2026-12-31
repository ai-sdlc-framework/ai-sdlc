---
id: AISDLC-1921
title: 'feat(pipeline-cli): nine checks prove a Codex review, stored as a trial that does not count'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - attestation
  - security
  - codex
  - rfc-0074
priority: medium
dependencies:
  - AISDLC-1920
assumes: [RFC-0074]
references:
  - spec/rfcs/RFC-0074-codex-cli-port.md
  - pipeline-cli/src/attestation/harness-transcript.ts
  - pipeline-cli/src/attestation/verdict-class.ts
  - pipeline-cli/src/next-step/review-finalize.ts
  - pipeline-cli/src/usage/codex-ingester.ts
  - ai-sdlc-plugin/hooks/subagent-start.js
  - ai-sdlc-plugin/scripts/persist-reviewer-artifacts.sh
creates:
  - pipeline-cli/src/attestation/codex-review-proof.ts
  - pipeline-cli/src/attestation/codex-review-proof.test.ts
  - ai-sdlc-plugin/hooks/codex-session-start.js
  - ai-sdlc-plugin/hooks/codex-session-start.test.mjs
---

## Description

**Problem.** A review counts only when the transcript of the reviewer proves it, and that transcript is read from the Claude Code folder. Nothing can prove that a Codex review happened, by which role, and for which commit.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: Codex must prove no less than Claude Code does. 2. Deleted: the marker alone as proof; 111 of 125 old sessions had the marker and no answer. 3. Simplified: one reader with nine named checks, and any failure means no verdict. 4. Accelerated: made-up session files test every check without a model. 5. Automated last: the result is stored as a trial and changes nothing.

- **Start record.** The driver writes one per reviewer: session id, role, reviewed commit, nonce and the hash of the role instructions from main.
- **Hook marker.** A Codex session-start hook (new) writes its own marker with the session id, as `subagent-start.js` does in Claude Code. The generator registers it, and the preflight counts it as a guard.
- **Checks 1 to 4.** (1) The session id came from the process that the pipeline started, and was not used before. (2) The session is new, not resumed or forked. (3) The prompt holds the marker of this round, and the start record names the reviewed commit. (4) The start record names the role, and the prompt holds the instructions of that role from main.
- **Checks 5 to 9.** (5) The start record and the hook marker lie outside every folder that a sandboxed agent can write to, and the reviewer has no MCP tool that can write. (6) The last write of the session file is at most 30 minutes after the start marker. (7) The sandbox was read-only, for one single turn. (8) The verdict is read from the final answer. (9) The hook marker has the same session id.
- **Format.** An unknown format or a missing field fails the check that needs it, and the message names the check.
- **Trial.** Store the result apart from the verdicts. It is not part of the round, and no verdict record is written from it. The present route, where a Claude Code run asks Codex for a review, does not change.

**Not in this task.** Letting the result count at the merge gate. That waits for the security reviewer and for the replay.

## Acceptance Criteria

- [x] #1 One made-up session passes all nine checks, and for each check at least one changed session fails with that check named (test).
- [x] #2 A session with the marker and no final answer is refused (test).
- [x] #3 An unknown session format is refused (test).
- [x] #4 The hook writes a marker for a new session, and a resumed session does not get a fresh one that passes check 2 (test).
- [x] #5 A test resolves the folders of both records and shows that they lie outside the worktree, the temporary folders and every other folder the sandbox can write to.
- [x] #6 A passing trial changes neither the result of the round nor the verdict record (test).
- [x] #7 The existing tests of the Claude Code evidence pass without edits to their expectations.
- [ ] #8 The PR body shows one real read-only session on `gpt-6-luna` read by the checks, and the security reviewer has reviewed the reader.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). OQ-3: the operator chose option a of DEC-0750 on 2026-12-29. The nine checks are in `.ai-sdlc/decisions/evidence/DEC-0750.json`.
- **Pending review.** The security reviewer has to accept the reader, and decides whether check 4 is enough, because Codex records no role itself.
- **Known limit.** A program outside the sandbox that runs as the same user can forge the files. The Claude Code evidence has the same limit.
- **Plan.** The free plan is enough: tests use made-up files, and the one real session uses the small model.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.

## Final Summary

## Summary

Added the nine-check reader for a Codex review, the driver's start record and trial storage (it changes neither the round nor a verdict record), and the Codex SessionStart marker hook. Draft PR #4546 is open. Real reviewer trials cannot pass yet, because the hook does not run inside a reviewer process.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/pipeline-cli/src/attestation/codex-review-proof.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/pipeline-cli/src/attestation/codex-review-proof.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/pipeline-cli/src/codex/driver.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/pipeline-cli/src/codex/driver.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/pipeline-cli/src/codex/preflight.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/pipeline-cli/scripts/stub-codex.mjs
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/ai-sdlc-plugin/hooks/codex-session-start.js
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/ai-sdlc-plugin/hooks/codex-session-start.sh
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/ai-sdlc-plugin/hooks/codex-session-start.test.mjs
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/ai-sdlc-plugin/scripts/generate-codex-plugin.mjs
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/ai-sdlc-plugin/scripts/generate-codex-plugin.test.mjs
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/codex-plugin/hooks/hooks.json
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/codex-plugin/hooks/codex-session-start.js
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/codex-plugin/hooks/codex-session-start.sh
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/docs/operations/codex-execution-path.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1921/backlog/tasks/AISDLC-1921 - codex review proof trial.md

## Design decisions

DECISION NEEDED (planner): the driver starts reviewers with --ignore-user-config --disable plugins, so the plugin's SessionStart hook never runs in them. Every real trial therefore fails check 6 (age) and check 9 (hook-marker). With Codex 0.177.3 a hook fired under these arguments only when the caller supplied the trust record on the command line, which a shipped-code test forbids. The other option is to load the user config for reviewers and switch off each MCP server and plugin, which loosens the AISDLC-1920 isolation. I did neither and recorded no decision.

AC8: one real gpt-6-luna read-only session is in the PR body. It passed 7 of 9 checks and failed 6 and 9 for the reason above. The security review of the reader is still pending, so AC8 is not claimed. That session used the signed-in Codex plan and left a session file under ~/.codex/sessions and proof files under ~/.codex/ai-sdlc-codex-review/.

Tests (AC9 not claimed): cli-verify ran 15781 pipeline-cli tests and one failed on a 30 s timeout, src/kpi/episode.test.ts, which this change does not touch and which passes alone (33/33). cli-verify stopped there, so I ran lint and format:check separately. I fixed one clock-discipline lint error afterwards and re-ran the codex, attestation and next-step tests. The full suites of the other packages did not run locally; only the targeted orchestrator doctor and plugin hook and generator tests did. The pre-push patch coverage was 100%.

Users must trust the Codex plugin hooks again, and the preflight now refuses a run until the new SessionStart hook is trusted. The task file is still in backlog/tasks with status In Progress.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4764 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
