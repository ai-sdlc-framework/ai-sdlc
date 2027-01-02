# Backlog workflow, RFC and execution-path reference

Reference material moved out of `CLAUDE.md` by AISDLC-651.2 to keep the per-turn fixed prefix small. The rules themselves stay in `CLAUDE.md`; this runbook holds the mechanics, incident history and tables.

## RFCs

Live in `spec/rfcs/RFC-NNNN-*.md`. Process: [`spec/rfcs/README.md`](../../spec/rfcs/README.md). Template: [`spec/rfcs/RFC-0001-template.md`](../../spec/rfcs/RFC-0001-template.md).

**Lifecycle field** (frontmatter, separate from sign-off checklist): `Draft` → `Ready for Review` → `Signed Off` → `Implemented`, or `Superseded`. Drafts land on main early — sign-off doesn't gate visibility. Legacy `status:` field retained for `scripts/check-rfc-docs.mjs`'s `requiresDocs` gate.

**Number lookup**: the canonical registry of every shipped, in-flight, withdrawn, and reserved RFC number is the [Registry](../../spec/rfcs/README.md#registry) table in `spec/rfcs/README.md` (AISDLC-165). To pick the next available number, read the "Next available number" line at the bottom of that table — do NOT scan the filesystem, the registry includes reservations that have no file yet.

**`requires:` vs `assumes:` — dependency-kind semantics (AISDLC-311).** RFC frontmatter splits inter-RFC dependencies into two explicit fields:

- **`requires:`** — runtime-code dependency. This RFC's implementation IMPORTS code from the listed RFCs. They MUST ship (lifecycle `Implemented`) before this RFC's implementation can ship. Use when removing the dep would cause a TypeScript / Node `import` error.
- **`assumes:`** — design-contract dependency. This RFC reads the listed RFCs as a design contract (type shape, schema, naming, semantics) but does NOT code-import. They only need to EXIST at `Ready for Review` or higher. Use when removing the dep would only leave a comment or design rationale stale.

**Example**: RFC-0031 (calibration-driven DID revision) assumes RFC-0009's DID schema as a design contract — its shipped code (`orchestrator/src/sa-scoring/revision-proposal.ts`) only imports `crypto.randomUUID`, not any RFC-0009 module. Correct: `assumes: [RFC-0009]`, not `requires: [RFC-0009]`.

**Gate composition:**

- **DoR upstream-OQ gate** — tasks BLOCK dispatch on open OQs / pre-`Signed Off` lifecycle of RFCs they list under `requires:` (or `references:` for legacy backward-compat). Tasks that list an RFC under `assumes:` are documentation-only — the gate does NOT block on the target's OQ / lifecycle status.
- **Lifecycle promotion** — when an RFC is promoted to `Implemented`, its `requires:` entries SHOULD also be `Implemented` (warning during AISDLC-311 soak window). `assumes:` entries only need to exist.
- **Docs-drift linter** (`scripts/check-rfc-docs.mjs`) — `requires:` / `assumes:` entries must reference real RFC IDs. When the RFC declares `implementedBy:` (source-tree paths) and the target also does, the linter scans for actual imports; missing imports surface a deprecation warning suggesting `assumes:`.

See [`spec/rfcs/README.md#requires-vs-assumes--dependency-kind-semantics-aisdlc-311`](../../spec/rfcs/README.md#requires-vs-assumes--dependency-kind-semantics-aisdlc-311) for the full contract.

## Backlog Workflow

Tasks live in `backlog/tasks/` (open) and `backlog/completed/` (closed); managed via `mcp__backlog__*` MCP tools. Filename **must be ASCII**; titles may use unicode (`scripts/check-backlog-ascii.sh` enforces on commit). It must also check out on Windows: none of `< > : " \\ | ? *`, no trailing space or dot (the script and `cli-file` refuse it).

### Non-dispatchable tasks (`dispatchable: false`) — AISDLC-243

Tasks that are **never** meant to be picked up by the autonomous orchestrator's developer subagent (soak phases, operator-only monitoring steps, investigation/diagnosis tasks) should carry `dispatchable: false` in their frontmatter. This prevents the orchestrator from wasting subscription time dispatching a subagent for work that requires human judgment.

```yaml
dispatchable: false # required to opt out of dispatch
dispatchableReason: 'Operator soak phase — no code work; operator monitors stability' # optional advisory
```

- **Default is `true`** — omitting the field means the task IS dispatchable (backward-compatible).
- **`blocked.reason`** is for temporary holds (awaiting external signal, soak windows that may eventually need code follow-up). Use `dispatchable: false` for tasks that are **permanently** not LLM-dispatchable.
- The `Dispatchability` filter runs AFTER `DependencyReadiness` and BEFORE `DorReadiness` in the orchestrator's admission chain, so non-dispatchable tasks skip the DoR log scan entirely.
- `cli-deps frontier --format table` annotates non-dispatchable frontier entries with `[non-dispatchable]` so operators can see the full frontier at a glance.
- Events: `OrchestratorBlockedByDispatchability` is emitted per-tick per-rejected-candidate to events.jsonl.

### Drift gate

`backlog-drift` checks every `references:` path in task frontmatter resolves. It is not run on commit (the pre-commit step was removed in AISDLC-712); it runs in CI (full repo) and on the filing paths. Every blocking path blocks on `error` severity only (AISDLC-1148, DEC-0289): CI, `scripts/check-governance-on-push.sh` and `cli-file` (which parses `backlog-drift check --json`); `info`/`warning` are surfaced but non-blocking. Auto-fix: `npx backlog-drift fix --task AISDLC-N`.

**Deliverables (`creates:`).** A path the task will create goes in a `creates:` frontmatter list, not in `references:`. Drift, DoR gate 3 and `task_create` skip the existence check for `creates:` entries; every consumer that reads `references:` (brief sequence groups, review-plan baseline scope, dev prompt) treats them as references. A path that must already exist stays in `references:` and is still checked.

### Upstream-OQ gate (AISDLC-296 / RFC-0011 extension)

`refineBacklogTask()` (the DoR ingress shim) now runs an **upstream-OQ gate** before the seven-point rubric. The gate checks every RFC referenced by the task (via `references:` frontmatter or bare `RFC-NNNN` in body) and **rejects the task** when:

- The RFC's `lifecycle:` field is `Draft` or `Ready for Review` (not `Signed Off` or `Implemented`), OR
- The RFC's `## Open Questions` section contains at least one unresolved entry (no `**Resolution:**` / `RESOLVED:` / `✅ RESOLVED` marker).

**Rejection** emits a `DorRejectedByOpenUpstreamOqEvent` and is included in `shouldRefuseExecution` when `evaluationMode === 'enforce'`.

**Manual override**: tasks with `blocked.reason` in their frontmatter skip the gate — the operator has explicitly acknowledged the OQ status:

```yaml
blocked:
  reason: 'RFC-0024 OQs acknowledged; operator walkthrough scheduled for 2026-05-20'
```

This prevents retroactive blocking of in-flight tasks and allows a graceful migration path. The override is logged to the calibration log.

**Code surface**: `pipeline-cli/src/dor/upstream-oq-gate.ts` — `checkUpstreamOqs()` is the entry point. All helpers (`extractRfcLifecycle`, `extractBlockedReason`, `findUnresolvedOqs`, `resolveRfcFilePath`) are exported for unit testing and reuse. `RefineBacklogTaskResult.upstreamOqCheck` exposes the full check result to callers.

### DoR ingress workflow gate (AISDLC-379)

`.github/workflows/dor-ingress.yml`'s `evaluate-pr-tasks` job **fails the `Evaluate backlog tasks changed by PR` status check** when any PR-staged backlog task has `overallVerdict: 'needs-clarification'` AND no `blocked.reason` override in frontmatter. Pre-AISDLC-379 the workflow posted the violations comment and then exited 0, so the check returned SUCCESS and auto-merge armed against PRs with unresolved Gate-3 violations (the 2026-05-20 RFC-0041 task-breakdown incident).

The decision is computed by `pipeline-cli dor-pr-has-violations`, which consumes the same JSONL the renderer reads and applies the same `extractBlockedReason()` parser as the upstream-OQ gate — one source of truth for what "violation with no override" means. The `Fail check on unresolved violations` step exits 1 with `::error::` annotations that surface in the PR Files-changed UI.

**Operator override mirrors the upstream-OQ gate**: tasks with `blocked.reason` in frontmatter bypass the workflow gate (the comment still posts as a `(override applied)` note). Use sparingly — every override is logged to the calibration log.

**Branch-protection helper**: `scripts/sync-dor-branch-protection.sh` PATCHes the canonical required-checks list (idempotent). Edit `REQUIRED_CONTEXTS` at the top of the script to add / remove a context, then re-run. Full runbook at [`docs/operations/dor-ingress-gate.md`](./dor-ingress-gate.md).

**Code surface**: `pipeline-cli/src/dor/pr-violations.ts` (`computePrViolations()`), the `dor-pr-has-violations` subcommand in `pipeline-cli/src/cli/index.ts`, and the `Compute has_violations` + `Fail check on unresolved violations` steps in `.github/workflows/dor-ingress.yml`. Hermetic tests: `pipeline-cli/src/dor/pr-violations.test.ts` + `.github/workflows/__tests__/dor-ingress.test.mjs`.

### Canonical execution paths

| Use case                                                                                                                  | Command                                                                                                                                                                                                                                                     | Billing                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Internal dogfood (backlog tasks)                                                                                          | `/ai-sdlc execute <task-id>` (e.g. `AISDLC-393`)                                                                                                                                                                                                            | Subscription (Claude Code Max)                                                                     |
| Internal dogfood (GitHub issues, subscription billing)                                                                    | `/ai-sdlc execute <issue-number>` (e.g. `612`, `#612`, `gh:612`)                                                                                                                                                                                            | Subscription (Agent SDK credit pool post-2026-06-15; refuses to fall back to API key) — AISDLC-393 |
| **Autonomous loop — hierarchy (RFC-0051; supersedes orchestrator-tick / dispatch-worker / execute-parallel, AISDLC-763)** | `cli-hierarchy up` (planner + dispatch + executors); see [`docs/operations/cli-hierarchy.md`](docs/operations/cli-hierarchy.md). The old `/ai-sdlc orchestrator-tick`, `dispatch-worker` and `execute-parallel*` commands are one-paragraph pointers to it. | Subscription interactive quota only — Sonnet for dev/code/test, Opus only for security.            |
| Manual cleanup                                                                                                            | `/ai-sdlc cleanup [<task-id>]`                                                                                                                                                                                                                              | n/a                                                                                                |
| Unattended watcher (API key; not an external-issue trigger)                                                               | `pnpm --filter @ai-sdlc/dogfood watch --issue <id>`                                                                                                                                                                                                         | API key                                                                                            |

**External issues (AISDLC-979).** The only external-issue path is `/ai-sdlc execute gh:<n>` run by a local agent. No CI workflow triggers on an issue label (the former `ai-eligible` label is removed from admission scoring and the generated config).

**Outsider-issue check (AISDLC-1269).** `/ai-sdlc execute gh:<n>` (`pipeline-cli/src/next-step/gh-issue.ts`) refuses an issue whose author association (from the GitHub API, never the issue text) is not `OWNER`, `MEMBER` or `COLLABORATOR`, unless a maintainer has applied the `execute-approved` label. The issue title is capped at 500 bytes and the description at 20000 bytes.

`/ai-sdlc execute` is the default for internal work. Worktree-isolated, auto-creates sibling-repo PRs from `permittedExternalPaths`, marks Done + moves task file in the same PR.

**GitHub issue named in a task (AISDLC-1369, AISDLC-1397).** A GitHub issue listed in a backlog task's `references:` is NOT closed when the task's PR merges: only the `gh:<n>` path writes `Closes #N`. For each issue of this repository the task names (an issue URL of the `origin` repository in `references:` or the body, or a bare `#N` entry in `references:`; a bare `#N` in prose and an issue URL of another repository are ignored), Step 11 adds a `Refs #N` line after `References <task-id>`. When the PR lands, the reconciler (`cli-dispatch reconcile`) reads the `Refs #N` lines of the merged PR's body and comments once on each issue with the PR number and merge sha (`pipeline-cli/src/hierarchy/landed-issue-comments.ts`); the landing record's `issueComments` holds the issues commented on, so a later pass posts nothing. A human closes the issue.

**AISDLC-393 — argument forms.** `/ai-sdlc execute` accepts (in this precedence order): `gh:<n>` (explicit GH-issue), `<prefix>-<number>` (backlog task ID like `AISDLC-393`, including hierarchical sub-IDs like `AISDLC-100.5`), `<number>` / `#<number>` (bare/hash-prefixed numeric → GH-issue). The reference parser lives in `dogfood/src/dispatch-execute-arg.ts` (`parseExecuteArg`) with hermetic test coverage. On the GH-issue path, NO backlog task file is created — the issue is the source of truth and the PR closes it via `Closes #N`. The watcher path (`pnpm --filter @ai-sdlc/dogfood watch --issue <id>`) accepts the same argument forms via the same parser, preserved unchanged for API-key/unattended/CI use. **Dispatch wiring:** the GH-issue path uses `fetchGhIssueAsTaskSpec()` (`dogfood/src/dispatch-from-issue.ts`) to synthesise an in-memory `TaskSpec`, then dispatches via `executePipeline({ taskSpec, sourceKind: 'gh-issue', issueNumber })` — the same composite the backlog-task path uses, just with two knobs flipped. Step 1 skips `findTaskFile`; Step 4 skips the frontmatter patch (sentinel still written) and materialises a transient synthetic task file at `<worktree>/backlog/tasks/<id> - <slug>.md` when `permittedExternalPaths` is non-empty so the PreToolUse hook resolves the allowlist (round-2 AC-2 fix; Step 13 removes the synthetic before push); Step 10 skips the tasks→completed move (attestation envelope still signed + committed); Step 11 formats the PR title with `(closes #N)` and prepends `Closes #N` to the body so the issue auto-closes on merge. **Billing safety (round 2 FINDING 2 fix):** the gh-issue branch pre-flights `claude` on PATH and refuses dispatch if the CLI is missing — refuses to fall back to `ANTHROPIC_API_KEY`-based SDK dispatch (paid API tokens) without explicit operator opt-in via the watcher path. **Latency (round 2 FINDING 3 fix):** the gh-issue branch fetches the issue once, caches the synthesised spec to a `$TMPDIR/aisdlc-393-spec-<n>-$$.json` tmpfile cleaned up on EXIT/INT/TERM, and feeds both the shell-scope TASK_ID extraction and the dispatch `node -e` block from that cache — no second `gh issue view` round-trip.

**Spawner kinds for `--spawner <kind>`** (AISDLC-349, default changed AISDLC-352; legacy `claude-cli` removed AISDLC-377.6):

- `mock` — fixtures only; for plumbing tests. Billing: none.
- `api-key` — uses `ANTHROPIC_API_KEY` via the Claude Code SDK. Billing: API token (pay-as-you-go or Agent SDK credit pool post-2026-06-15).
- `claude` — **(DEFAULT since AISDLC-352)** shells out to `claude -p` via `child_process.spawn`. **Use this for shell-driven dispatch** (no slash command body around). Billing: subscription (Agent SDK credit pool, $200/mo on Max-20x). AISDLC-349. **Warning**: if `ANTHROPIC_API_KEY` is also set in env and `AI_SDLC_ORCHESTRATOR_SPAWNER_FALLBACK=api-key` is configured, a spawner error can silently fall through to paid API tokens — the CLI warns at start.
- ~~`codex`~~ — **removed (AISDLC-1924)**. Run a task in Codex with `ai-sdlc-pipeline codex-run --task <id>`.
- `copilot` — dispatches via GitHub Copilot CLI bridge (`COPILOT_SPAWN_AGENT_BIN`). Resolver throws a clear configuration error before any pipeline mutation when the env var is unset — refuses to silently fall back to `ANTHROPIC_API_KEY` billing. Billing: GitHub Copilot subscription. AISDLC-429.2 + AISDLC-429.3. See [`docs/operations/copilot-spawner.md`](./copilot-spawner.md).
- ~~`claude-cli`~~ — **removed in RFC-0041 Phase 3.3 (AISDLC-377.6)** after the AISDLC-377.4 deprecation-warning window. Was the `ClaudeCliInlineSpawner` inline-manifest path (AISDLC-198). For subscription-billed parallel autonomous drain, use the session hierarchy (`cli-hierarchy up`, RFC-0051). Migration breadcrumb: [`docs/operations/claude-cli-spawner-removed.md`](docs/operations/claude-cli-spawner-removed.md).

**New dispatch patterns (RFC-0041 Conductor/Worker Architecture)**:

- `in-session-agent` — each Worker is a separate operator-opened CC session (now an executor under `cli-hierarchy`; the `/ai-sdlc dispatch-worker` command is retired, AISDLC-763); tasks are claimed from the Dispatch Board (`.ai-sdlc/dispatch/queue/`) via foreground `Agent` calls (no watchdog, subscription quota). **Recommended default for autonomous drain.** N sessions = N-wide parallelism at zero incremental cost.
- `claude-p-shell` — Workers are `env -u CLAUDECODE claude -p` subprocesses spawned by `cli-dispatch-supervisor`. Operator-controlled 30 min watchdog. Draws Agent SDK credit pool post-2026-06-15. For headless/CI contexts where no operator CC session is available.

The Step 0-13 pipeline lives in `pipeline-cli/` (`@ai-sdlc/pipeline-cli`). Tier 1 = slash command body (subscription). Tier 2 = `executePipeline()` library + `SubagentSpawner` injection (API-key, MockSpawner, etc.). Refs: `pipeline-cli/{README,docs/spawner,docs/steps}.md`, RFC-0012.

### Pipeline hotfix lane (AISDLC-1024)

Executors run pipeline-cli from this repo's build at `main` HEAD; that stays the default. The one exception is a task labelled `pipeline-hotfix` (filed by the canary handler, AISDLC-1023), so a fix for a broken pipeline never ships through its own bug.

- **Known-good file:** the canary green handler writes `.ai-sdlc/dispatch/pipeline-known-good.json` (`{"sha", "recordedAt"}`), the last canary-green sha.
- **Claim side:** `/ai-sdlc execute` runs `ai-sdlc-plugin/scripts/hotfix-pipeline-ref.mjs <task>`; for a `pipeline-hotfix` task whose known-good sha differs from HEAD it exports `AI_SDLC_PIPELINE_REF=<sha>` for the whole run. Step 11 records the sha under "Pipeline build" in the PR body.
- **Resolver:** with `AI_SDLC_PIPELINE_REF` set, `resolve-pipeline-cli.sh` builds (or reuses) pipeline-cli at that commit in a detached scratch worktree `.ai-sdlc/pipeline-builds/<sha>/` (gitignored, outside `.worktrees/`) and prints the build it chose on stderr. Unset, it uses HEAD.
- **Verifier:** the envelope's `pipelineVersion` is forensic only, so an envelope signed by the older build verifies.

### Done semantics

All paths: task file is moved to `backlog/completed/` in the originating PR's own diff via the `scripts/check-task-moved.sh` pre-push hook (AISDLC-220). The hook detects `(AISDLC-N)` in any commit subject in the push range, invokes the AISDLC-203 atomic helper, and commits the move as a chore commit — so the lifecycle close lands atomically with the work commit in the same PR.

- **`/ai-sdlc execute` path**: the developer subagent moves the file to `backlog/completed/` BEFORE push. The hook detects the file is already in completed/ and no-ops (idempotent).
- **Ad-hoc / external contributor path**: if the file is still in `backlog/tasks/` at push time, the hook auto-moves it. Zero friction, zero learning curve.

### Cross-repo writes — `permittedExternalPaths`

Tasks needing sibling-repo writes (e.g. `../ai-sdlc-io/`) declare an allowlist:

```yaml
permittedExternalPaths:
  - '../ai-sdlc-io/'
```

The PreToolUse hook reads `<worktree>/.active-task` (per-worktree sentinel, AISDLC-81) to resolve which allowlist applies. Without the file, cross-repo writes are denied. The developer subagent writes; `/ai-sdlc execute` Step 12 creates the parallel sibling PRs. Env fallback: `AI_SDLC_ACTIVE_TASK_ID`.

### Filing cleanup (AISDLC-950)

After `cli-file task` / `cli-file decision` pushes the filing branch, it removes the untracked source copy from the parent when it is byte-identical to the committed copy (for decisions, the per-event files). A tracked or differing file is kept and a `[cli-file] kept ...` line says why. Step 0.5 (`00-5-sync-parent.ts`) skips an untracked `backlog/tasks/` file whose `ai-sdlc/file-<id>` branch already exists (local or `origin`) and names the branch, instead of aborting on `git worktree add -b`.

### Closing a superseded or withdrawn task (AISDLC-1241)

`cli-file task --close <id> --reason <text> [--superseded-by <id>] [--pr]` is the sanctioned exit for a task that will never have a PR. It reads the task from `origin/main`, sets `status: Done`, appends a `## Closed` section (reason, superseding id, date), moves the file to `backlog/completed/` and opens an armed filing PR on `ai-sdlc/file-<id>` (a move, so the review-task "no task files added" gate is not triggered; the reconciler classifies the branch as a filing, so no task "landed" record is written). Unlike `--update`, which edits in place and refuses a completed task, `--close` refuses an empty `--reason`, an id with an open PR, a live inflight claim or a queued manifest, and an id already in `backlog/completed/`. Without `--pr` it only pushes the branch.

### Step 0 sweep GitHub cost and cache (AISDLC-958)

Step 0 (`pipeline-cli/src/steps/00-sweep.ts`) makes at most one GitHub call per run, however many worktrees exist: a single `gh pr list --state all --limit 200 --json number,state,headRefName,mergedAt`, matched to worktree branches locally. Branches whose PR is `MERGED` or `CLOSED` are recorded in `.ai-sdlc/sweep-landed-cache.json` (gitignored) together with the worktree HEAD sha, and are never queried again while the sha is unchanged; a run where every worktree is cached makes zero calls. Entries drop out when the worktree is removed or swept, and a branch whose HEAD moved (for example a new PR after new commits) is re-queried. Open and PR-less branches are never cached. Limitation: only the 200 most recent PRs are visible, so an older PR is treated as "no PR" until it is found. To clear the cache, delete `.ai-sdlc/sweep-landed-cache.json`; the next sweep rebuilds it with one call.

### Parallel runs

Each `/ai-sdlc execute` runs in its own Claude Code session with its own per-worktree sentinel. Fan out via `/loop /ai-sdlc execute <task-id>` or multiple terminals — no shared mutable state to race on. Pre-push hook serializes only at push (Step 11); Steps 5-10 run fully in parallel across runs.

Plugin subagents cannot use the `Agent` tool (Claude Code filters it one level deep — verified via AISDLC-69.2 test). The pipeline therefore lives inline in the slash command body, not in a subagent middleman (AISDLC-82 reverted by AISDLC-98).

### Developer pushes only from the task worktree (AISDLC-1019)

A push typed in the Pattern C parent (on `main`, same remote) overwrites the task branch with main's content; GitHub then auto-closes the PR because its head equals its base. Three layers stop it:

- The `worktree-cwd` prompt rule (rendered into `developer.md`) says every git write runs with the task worktree as cwd and the subagent never runs `gh pr reopen`; a closed PR is reported in `notes` and routed to dispatch.
- The PreToolUse hook `parent-on-main.sh` denies a push to a `refs/heads/ai-sdlc/aisdlc-*` branch (explicit refspec, or a bare push whose upstream is such a branch) when the cwd is the parent, and names the worktree to use. Filing branches and `main` are not affected.
- Step 11 (`checkClobberSignature`) refuses to push when the git toplevel of the push cwd is not the task worktree, or when `HEAD` equals `origin/main` while `origin/<branch>` already has commits ahead of main.

**Recovery for a clobbered task branch.** Do not reopen the PR from the parent. From the task worktree (its `HEAD` still holds the real commits), run the lease push `git push --force-with-lease origin HEAD:refs/heads/<branch>`, confirm the remote head matches `git rev-parse HEAD`, then `gh pr ready <pr>` (reopen is an operator or dispatch action). If the parent's upstream was changed, restore it with `git -C <parent> branch --set-upstream-to=origin/main main`.

### Lifecycle rules

- **Subagent session markers (AISDLC-1260)**: the `SubagentStart` hook writes `.ai-sdlc/subagent-sessions/<agent-id>.json` into the task worktree named by the session cwd, `AI_SDLC_ACTIVE_TASK_ID` or `.worktrees/.active-task` (resolver: `ai-sdlc-plugin/hooks/lib/marker-root.js`). With no active task it falls back to the parent checkout, where `ai-sdlc init` / `execute` gitignore `.ai-sdlc/subagent-sessions/` so Step 0.5 never sees them as untracked; Step 0.5 names any other untracked path in its notice without refusing (AISDLC-1710). Readers search both the worktree and the main checkout.
- **Create-before-execution**: when a plan spans multiple tasks, create them ALL before dispatching. In Pattern C projects (non-bare parent repo + `.worktrees/` isolates), use `mcp__plugin_ai-sdlc_ai-sdlc__task_create` — it routes writes to the active worktree so files survive the next `git reset --hard` on the parent. In plain (non-Pattern-C) projects `mcp__backlog__task_create` is fine.
- **Claim on start**: status → `In Progress` (auto by `/ai-sdlc execute`).
- **Complete = TWO steps**: `mcp__backlog__task_edit` (status, ACs, finalSummary) + `mcp__backlog__task_complete` (moves file). File location is source of truth. Run the workspace test suite + lint before flipping.
- **Never leave `To Do` after implementation.** A task isn't closed until it's in `backlog/completed/`.

### `finalSummary` template

```markdown
**AISDLC-1026 - a resume of a delivered task does not touch the task file.** When Step 1 reports a resumed completed task (the file is already under `backlog/completed/` with `status: Done`), Step 4 skips the status flip and the rollback never rewrites it, so the worktree stays clean for Step 10.5. The rollback restores the status it actually read and, when that read failed, leaves the file alone and logs it. The Step 10.5 dirty-tree refusal lists the dirty paths.

**AISDLC-1257 - Step 10.5 commits the task-file edit next to the ledger.** Before the pre-sign rebase, Step 10.5 commits the review ledger and any uncommitted modification to the task's own file under `backlog/tasks/` (Step 4's status flip) in one `chore` commit; no commit is made when the file is clean or already under `backlog/completed/`. Any other dirty tracked path still fails with `dirty-worktree`; `Dirty paths:` lists tracked paths only, and untracked `.active-task`, `.ai-sdlc/.last-build-sha` and `.ai-sdlc/review-state/` appear in a separate `Untracked runtime files (add to .gitignore):` note.

**AISDLC-1016 - Step 11 lease push of its own rebase.** Step 11 rebases onto `origin/main` before it pushes, so a branch already on the remote (an earlier push or a resume) is rewritten and the plain push is rejected non-fast-forward. When that happens Step 11 fetches the branch and checks that the remote head is an ancestor of the ref it held before its own rebase, which makes it the pre-rebase copy of the same patch and not foreign work. If so, and the trusted `spec.governance.allowForcePush` policy (read by `loadOperationalPolicy`, the reader the hook shares) allows it, it pushes once with `--force-with-lease=refs/heads/<branch>:<observed remote head>` and reports `pushed: true`. Modes honoured: `lease` = any non-protected branch; `leaseOnOwnBranch` = only from the task's own registered worktree; `never` = no push. A foreign commit on the remote, a protected branch, or an unverifiable remote head keeps the abort with `pushed: false`. Step 10 now stages the reviewer transcript leaves and review records (`ATTESTATION_ARTIFACT_PATHS`) in the attestation chore commit, and the playbook `rebase-push` and `drop-chores` actions treat a tree holding only those paths as clean (`rebase-push` rebases with `--autostash`).

## Summary

<one-paragraph: what shipped>

## Changes

- `path/to/file.ts` (new|modified): <what + why>

## Design decisions

- **<Decision>**: <reason + tradeoff>

## Verification

- `pnpm build` — clean
- `pnpm test` — <counts>
- `pnpm lint` — clean

## Follow-up

<every item cites a task or issue id (e.g. AISDLC-123 or #123), or starts with "declined: <reason>"; or write "(none)">
```

### When NOT to create a backlog task

- Inline fixes caught during review (use the PR).
- Trivial chores (deps, config, typos).
- Exploration/spikes (retroactively if it becomes real work).

## `fixesPr` takeover end to end (AISDLC-1054, AISDLC-1070)

`fixesPr` makes a task land on an existing PR instead of opening a new one. The PR resolves to a head branch once, at claim time; every later step only sees a branch.

1. **Entry.** `cli-file --fixes-pr <n>` runs `gh pr view <n> --json headRefName,isCrossRepository` and writes `fixesPr` and `prHeadRef` into the brief entry (`brief-format.ts`). A brief written by hand may carry both fields.
2. **Dispatch.** `briefToEnqueueEntries` (`dispatch-loop.ts`) copies both into the entry, and `enqueueTasks` writes them into the board manifest, which the claim moves to `inflight/`. A resume manifest keeps them.
3. **Step 2.** `execute-pipeline` reads `fixesPr` and `prHeadRef` from the inflight manifest; `computeBranchName` returns `prHeadRef` (or reads it with `gh pr view`) instead of computing a fresh branch name.
4. **Step 3.** The run is a resume: the worktree is created from `origin/<head branch>` (or reuses the existing one), so it tracks the PR branch.
5. **Step 11.** Pushes to the PR branch with the lease push (DEC-0264, `--force-with-lease=refs/heads/<branch>:<observed remote head>`), appends `Fixed by <task id>` to the PR body and runs no `gh pr create`; the returned `prUrl` is the existing PR.

**Refusals (named reason, never a silent fallback to a new branch).** A PR whose head is in another repository (a fork) and a head branch that is protected (built-in list, e.g. `main`) are refused at filing (`cli-file`) and again in Step 2. Test: `pipeline-cli/src/steps/fixes-pr-pipeline.test.ts`.

## Workspace build after a rebase (AISDLC-1111)

The tree that is signed and pushed is built from the sources being pushed. Step 3 (setup and resume) and Step 11 (after its late rebase, which also covers a fix-round resume) call `ensureWorkspaceBuilt`, which runs `pnpm build` when HEAD moved since the last build or when `orchestrator/dist/runtime/attestations.js` or `reference/dist/index.js` is absent, and records the build sha in `.ai-sdlc/.last-build-sha` (gitignored). An unmoved HEAD with the dist present pays nothing. A failed build stops Step 11 before sign and push with the build output as the reason. No tooling ceiling is involved.
