# Workflow engine (RFC-0056 phase 3)

`ai-sdlc-pipeline next-step` runs the workflow engine (AISDLC-1077) with no
environment flag (`pipeline-cli/src/workflow/engine.ts`, host in `execute-host.ts`), so every
execute round gets the iteration cap, the review fan-out cap, the hygiene nodes and the frozen set.

## One path

The engine is the only `next-step` driver. The legacy state machine and its environment escape
hatch were removed (AISDLC-1940). A state file begun by the state machine has no `workflow` key
and is refused; start a fresh run with `--fresh`, or delete the state file.

## Reading a run's engine records

Open the state JSON (`--state`, default under `.ai-sdlc/`): `workflow.path/sha256/baseSha` name the
document, `workflow.records[]` has one entry per node run (node id, outcome, iteration), and
`workflow.pending` is the instruction awaiting a reply. The signed envelope carries the same
`workflowDigest`. An absent `workflow` key means the removed state machine produced the state.

## What the engine does

- Loads `.ai-sdlc/workflow.yaml` from the base branch only (`git show <base>:...`, the
  `review-config.yaml` rule). A document that exists only in the working tree is ignored; with
  no document on the base branch the built-in default (`cli-workflow graph`) runs. The base ref
  is `origin/main`, or `AI_SDLC_WORKFLOW_BASE_REF`.
- Refuses, before any node runs: a document not loaded from the base branch, an agent declared as
  an anchor, a path to `ship` that crosses no anchor, an undeclared cycle, an unknown `impl`, and
  a fan-out that expects zero returns.
- Per call: computes the ready set over a Kahn order, runs `step` and `anchor` nodes in process,
  returns the first `agent` or `fanout` node as one spawn instruction (the same `--result` reply
  protocol for every node).
- Persists one record per node run in the state JSON under `workflow.records`; a resume replays
  them. The loop `max` on an edge is the cap on developer passes (the developer iteration cap);
  when it is spent the run opens the PR flagged `needs-human-attention`.

## Join rules

A fan-out with `expect: n` or `quorum(k)` needs at least that many returns; with fewer the run
stops. `expect: all` (the default) is joined by the `aggregate` step, where a missing reviewer is a
critical finding. That rule is frozen and also applies to the review fan-out under any `expect`.
An overlay changing `expect` on the review node is refused without a decision record.

## Human nodes

A `human` node files one decision for the operator (options `proceed` and `stop`, the node's
`prompt` in the body), tells the dispatch session, and stops the run with
`cause: waiting-for-human`. The state file keeps the run in phase `awaiting-human`;
`next-step --fresh` keeps such a state while the worktree exists. Answer with
`cli-decisions answer <id> proceed`, then run `/ai-sdlc execute <task-id>` again: the run continues
at the node and earlier nodes do not run again. Any other answer, or a withdrawn decision, stops
the run. Answers are read from the main checkout's store, `origin/main` and the decisions sync
branch, never from the task worktree. To drop a paused run, delete its state file. Put the node
after `upkeep`. A `when` may read the answer as `<node>.answer`.

## Non-gating (shadow) nodes

An `agent` node with `gating: false` (RFC-0056 OQ-1) runs beside the gating reviewers, but its
report is set aside before the join and `aggregate`, and is appended to the comparison ledger
(`<state>.files/workflow-comparison-ledger.jsonl`) with `gating: false`. `sample: 1/N` (or `N`)
runs the node when the PR number is a multiple of N (the task number when no PR exists yet);
otherwise the skip is recorded on the node and in the ledger.

## Attestation

`sign-v6` adds `workflowDigest: { path, sha256, baseSha }` to the envelope when the run state
(`--workflow-state`, or `AI_SDLC_WORKFLOW_STATE`, which the ship step passes to the sign and push spawns only) holds engine records.
`verify-core.mjs` recomputes the digest from `baseSha` when the field is present, and refuses an
envelope whose run state shows engine records but no digest. A run on the built-in default records
`path: builtin:execute-task`, and the verifier then requires that `baseSha` holds no document.
Envelopes without the field verify unchanged. The three path-exclusion lists
(`PATCH_ID_EXCLUSIONS`, `ATTESTATION_PATH_EXCLUSIONS`, `PATCH_ID_EXCLUSIONS_FALLBACK`) are unchanged:
`.ai-sdlc/workflow.yaml` stays inside the reviewed patch.

## Replay gate

`pipeline-cli/src/workflow/replay.test.ts` runs in `pnpm test` and drives the engine over the
fixtures in `pipeline-cli/test/fixtures/workflow/replay/`, comparing instruction sequences, exit
codes, collaborator calls and operator log lines with the recorded results in `expected/`. Change a
recorded result only when the behaviour is meant to change.

## Removed with this phase

- The MCP `pipeline_step_*` tools (`next-step` is the one orchestrator).
- `pipeline.yaml spec.stages` and `stages[].condition` are deprecated: still accepted for one
  release, with one warning per process when a Pipeline sets them.

## Overlays and the frozen set (RFC-0056 phase 4)

A document with `metadata.extends: ai-sdlc/execute-task@<version>` is applied over the plugin
default (`workflow/overlay.ts`). Allowed: add nodes and edges, change `with` (for example
`plan.with.lenses`, which must keep `security`; without `staged` the staged review is off), lower
caps and `loop.max`, remove non-frozen nodes (a removed mid-chain node is bridged). Refused, each
message `<rule>: <what>; enforcer: <file>`: touching a frozen node, a fanout `cap` or loop `max`
above the plugin ceiling (`REVIEW_FANOUT_CAP`, `DEFAULT_MAX_ITERATIONS`), loosening `expect`,
removing the last anchor before `ship`, an agent as an anchor.

The frozen list is `FROZEN_SET`; a test asserts every cited enforcer file exists. A frozen entry
changes only when `metadata.decisions: [DEC-NNNN]` names ids that resolve in the catalog on the
base branch (never the working tree); the last-anchor rule has no such override. Full documents
without `extends` are checked against the default the same way. Promoting the staged lens or a
`gating: false` node to gating is a tightening, accepted with the authorizing reference
(RFC-0052 OQ-2) logged. `pr-lifecycle.yaml` is read from the base branch like the other configs.

## Step 6 verify gate (AISDLC-1078)

Step 6 does not trust the developer's self-reported `verifications`. After the return parses, `executePipeline` runs the claimed manifest's `spec.verifyCommands` (`pnpm build`, `pnpm test`, `pnpm lint`, `pnpm format:check` by default) in the task worktree through the injected runner (`sh -c`), in order, stopping at the first non-zero exit. Implementation: `pipeline-cli/src/steps/verify-commands.ts`; the workflow engine step node reuses the same functions.

- **Per-command timeout:** `PipelineOptions.verifyTimeoutMs`, default 20 minutes. A timed-out command counts as red.
- **Authoritative record:** `<artifacts>/verify-runs/<task-id>.json` holds `verifications` (from exit codes), the per-command exit code and last 60 output lines, and `developerClaimed` (the developer's report, for the record only).
- **Red:** the run returns to step 5 with the failing command and tail as developer feedback, no reviewer is built, and the round counts against `maxReviewIterations` (the review loop gets the remainder). Still red at the cap yields `developer-failed`.
- **Honesty event:** a developer that claimed green while code found red appends a `developer-honesty` line to `.ai-sdlc/usage/developer-honesty.jsonl`.
- **Docs-only:** `verifyCommands: []` records `skipped: docs-only` and proceeds.
- **No manifest:** runs without a claimed dispatch manifest (inline specs, resume re-entry) have no `verifyCommands` and keep the previous behaviour.
