---
id: AISDLC-1466
title: "Rotation gated by deterministic code, not a model turn; detect a clear without a handoff and point the next session at the previous transcript (DEC-0455 a)"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - ai-sdlc-plugin
  - hierarchy
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/executor.ts
  - ai-sdlc-plugin/hooks/hierarchy/planner.ts
  - ai-sdlc-plugin/hooks/hierarchy/register.tsx
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - pipeline-cli/src/hierarchy/handoff-proof.ts
  - pipeline-cli/src/hierarchy/transcript-recall.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - ai-sdlc-plugin/commands/planner.md
  - docs/operations/cli-hierarchy.md
---

## Description

**Incident (2026-11-28, ai-sdlc-enterprise planner, session 2ec73b38).** The planner crossed 150k at 18:02:19Z inside a 15-minute turn and ended that turn at 249k. At the turn end (18:16:17Z) the module submitted the handoff prompt. The model ran `handoff write` and rewrote the `## RESUME HERE` block both times (18:16, 18:17). Both times `handoff verify` failed, so the module alerted and never cleared (`log/rotations.jsonl`: `tokens 249055, handoffOk false, clearOk false`). All 4 module rotations logged in that repo since AISDLC-1464 (executors ent-24, ent-29, ent-44 and the planner) failed the same way. This repo has no `log/rotations.jsonl` at all, so no module rotation has been recorded here since then.

Findings:
- The CLI proof works. On a copy of the enterprise board, `handoff mark` → `handoff write` → block rewrite → `handoff verify` returns `proven: true`.
- The module's `cli-hierarchy handoff ...` calls fail or reach the wrong place. The module's `handoff unproven` call never added its planner line to `rotation.log`, but its `node -e` append to `log/rotations.jsonl` landed. `handoffCli` (`executor.ts` ~498) passes `--board-dir` only when module `options.boardDir` is set, and `hooks/hooks.json` registers the module with no options. The rotation-log writer goes through `resolveBoardDir` and gets an absolute path; `handoffCli` doesn't. Its bin falls back to the repo-relative `pipeline-cli/bin/cli-hierarchy.mjs` when `cli-bin.json` cannot be read, and that path does not exist in an adopter repo.
- Design defect: DEC-0455 a says the module rotates itself as code (`handoff write` via `$.process.run`, then `$.command.run clear`). AISDLC-1448 put a model turn and a model-written RESUME-hash proof in front of the clear. A gate that needs a model to cooperate is not deterministic. With "two prompts, then never clear", any failure leaves the session growing with no limit. Operator, 2026-11-28: "it should be deterministic code that executes, depending on the agent to complete the gate is problematic and non deterministic."

Second problem (operator, 2026-11-28): sessions have repeatedly been cleared with no handoff written (manual `/clear`, crashes, host compaction, forced restarts). The next session then reads the last handoff, which predates whatever happened afterwards, and does not know it is stale. The fresh session must detect that and be pointed at the previous transcript. `recordDyingTranscript` / `readDyingTranscript` (`transcript-recall.ts` ~305-331) already record a transcript path, but only on a proven verify or a restart.

**Five-step review (requirements first).**
1. Question: the requirement is "a session over its threshold is cleared, and its successor knows everything that happened before the clear". It is not "the model writes a RESUME block before the clear". The model-written block is useful context, not a safety property.
2. Delete: the RESUME-hash proof as the gate for the clear (`handoffProven` / `checkHandoffProof` used as the clear gate, the `rotationBlocked` "never clear" end state and the "two prompts then alert" loop). Also delete the repo-relative `HIERARCHY_CLI` fallback for adopters.
3. Simplify: one gate, run as code. The module runs `handoff write` itself through `$.process.run` with an absolute bin and an absolute `--board-dir`, both from the same resolver as the log writer. A zero exit code plus the file existing is the proof; then `clear`.
4. Accelerate: the model handoff prompt stays as a best-effort enrichment, limited to one turn or 5 minutes, whichever comes first. Its result never blocks the clear.
5. Automate: every clear, whatever caused it, leaves a record naming the previous transcript. Every session start compares that record with the handoff and tells the session when the handoff is stale.

## Fix

A. **Clearing depends only on code.** At the turn end after the threshold is crossed (never mid-turn; keep the operator-question deferral), the module:
   1. optionally submits the handoff prompt once. If that turn ends within the limit, its block is kept, and nothing is checked about it;
   2. runs `handoff write --role <role> --name <name> --board-dir <abs>` itself and records the session's transcript path (`recordDyingTranscript`) on the same call;
   3. clears when the exit code is 0 and the file exists. If the write fails, it retries once on the next turn end, then goes to D.

B. **Every handoff call resolves the board the same way.** `handoffCli` uses `resolveBoardDir` (absolute `boardDir`, else `CLAUDE_PROJECT_DIR`, else the root found from the cwd) and an absolute bin from `cli-bin.json`. With no bin, it logs one line, alerts, and goes to D; it never calls the repo-relative path in an adopter repo. Test: a run from a working directory outside the project resolves the right board and bin.

C. **Detect a clear without a handoff.** Every session end or clear the module or CLI can see (module rotation, forced restart, `SessionEnd` / host clear and compact hooks where available) writes `<board>/handoff/dying-<name>.json` with the transcript path, session id, time and whether a handoff was written for that session (`handoffWrittenAt`, or null). `handoff read --role <role>` and the `/ai-sdlc:planner` and executor resume paths compare it with the handoff file. When the previous session ended after the last handoff write, or with `handoffWrittenAt: null`, `handoff read` prints a leading `## STALE HANDOFF` section. That section gives the previous transcript path, the time of the gap, and the recall command, for example `cli-hierarchy recall --transcript <path> --since <last handoff write>`, or whatever `transcript-recall.ts` already provides. The session reads that section before it acts. The planner command text points at it.

D. **A hard ceiling.** When a session reaches 1.5× its configured threshold and is still not rotated (the write failed twice, or no bin), the module compacts with the role summary. If compaction is refused, it exits so `cli-hierarchy up` restarts the session. Each step writes a `rotations.jsonl` line with its `fallback`. C makes sure the successor still sees the previous transcript. The 1.5× factor is a planner default (class a); `contextThresholds` can set it per role.

E. **Logging.** `rotations.jsonl` keeps one line per attempt. Add a `reason` field (`write-failed`, `no-bin`, `ceiling-compact`, `ceiling-exit`, `ok`) and the model-prompt outcome (`enriched`, `timeout`, `skipped`).

Authority: DEC-0455 option a (on main) plus the operator's 2026-11-28 instruction in the planner session. This replaces AISDLC-1448's model-proof gate with a code-run gate. The clear is still blocked until the handoff file is written, and D adds a ceiling, so no control is loosened. AISDLC-1465's evidence gate (5 successful module rotations) depends on this task.

## Acceptance Criteria
- [ ] #1 Vitest: when the model ignores or refuses the handoff prompt, an over-threshold planner and an over-threshold executor still run `handoff write` through `$.process.run` and clear. The `rotations.jsonl` line shows `handoffOk: true, clearOk: true`.
- [ ] #2 Vitest: `handoffCli` passes an absolute `--board-dir` and an absolute bin when module options are empty and the process cwd is outside the project. No call uses `pipeline-cli/bin/cli-hierarchy.mjs` when `cli-bin.json` names a bin.
- [ ] #3 Vitest: a failed `handoff write` is retried once, then the session compacts at 1.5× threshold, then exits if compaction is refused. Each step is logged with its `reason`.
- [ ] #4 Vitest: after a clear with no handoff written (simulated host clear, forced restart, and a crash with no module involvement), `handoff read` prints `## STALE HANDOFF` naming the previous transcript path and the recall command. After a normal rotation it prints no such section.
- [ ] #5 `ai-sdlc-plugin/commands/planner.md` and the executor resume path tell the session to read a `## STALE HANDOFF` section and recall the previous transcript before acting. `docs/operations/cli-hierarchy.md` describes the code-run gate, the ceiling and the stale-handoff record.
- [ ] #6 Manual check written in the PR body: in a live planner session with a low `contextThresholds.planner`, the module rotates once on its own, and a manual `/clear` produces the stale-handoff notice in the next `handoff read`.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
