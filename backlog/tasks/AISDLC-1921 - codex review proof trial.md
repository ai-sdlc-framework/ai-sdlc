---
id: AISDLC-1921
title: 'feat(pipeline-cli): nine checks prove a Codex review, stored as a trial that does not count'
status: In Progress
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

- [ ] #1 One made-up session passes all nine checks, and for each check at least one changed session fails with that check named (test).
- [ ] #2 A session with the marker and no final answer is refused (test).
- [ ] #3 An unknown session format is refused (test).
- [ ] #4 The hook writes a marker for a new session, and a resumed session does not get a fresh one that passes check 2 (test).
- [ ] #5 A test resolves the folders of both records and shows that they lie outside the worktree, the temporary folders and every other folder the sandbox can write to.
- [ ] #6 A passing trial changes neither the result of the round nor the verdict record (test).
- [ ] #7 The existing tests of the Claude Code evidence pass without edits to their expectations.
- [ ] #8 The PR body shows one real read-only session on `gpt-6-luna` read by the checks, and the security reviewer has reviewed the reader.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0074, signed off by the operator on 2026-12-29 (#4437). OQ-3: the operator chose option a of DEC-0750 on 2026-12-29. The nine checks are in `.ai-sdlc/decisions/evidence/DEC-0750.json`.
- **Pending review.** The security reviewer has to accept the reader, and decides whether check 4 is enough, because Codex records no role itself.
- **Known limit.** A program outside the sandbox that runs as the same user can forge the files. The Claude Code evidence has the same limit.
- **Plan.** The free plan is enough: tests use made-up files, and the one real session uses the small model.
- **Knowledge store.** RFC-0074 records that `cli-context query` for "codex harness" returned no entry on 2026-12-28.
