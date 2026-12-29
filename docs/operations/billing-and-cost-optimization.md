# Billing and cost optimization — calling the AI-SDLC orchestrator

> **Audience**: AI-SDLC adopters who run the framework against their own
> projects (forge teams, internal dogfood operators, third-party adopters
> shipping with the marketplace plugin).
>
> **Purpose**: explain every supported way to invoke the orchestrator, which
> Claude account / billing pool each one consumes, and the recommended pattern
> for keeping cost low.

If you're new to AI-SDLC, start with [`docs/operations/cli-hierarchy.md`](./cli-hierarchy.md). Come here when you need to understand the cost implications of each dispatch path or you're wiring CI / GitHub Actions and want to avoid surprise bills.

---

## TL;DR — pick the right path

| You want to… | Run | Bills against |
|---|---|---|
| Type a one-off task interactively | `/ai-sdlc execute <task-id>` in Claude Code | Your **interactive Max-20x quota** |
| **Continuous autonomous loop — zero incremental cost (post-2026-06-15)** | `cli-hierarchy up` (executors run in interactive Claude Code sessions) | Your **interactive Max-20x quota** (Agent SDK credit NOT drawn) |
| Dispatch a single backlog task headless from a terminal | `node pipeline-cli/bin/ai-sdlc-pipeline.mjs execute <task-id> --run --spawner api-key` | **$200/mo Agent SDK credit** (Max-20x), then API-key overflow |
| Run reviewers + attestation IN CI on every push | `ai-sdlc-review.yml` GitHub Actions | **$200/mo Agent SDK credit** (Max-20x), then API-key overflow |
| Skip CI-side reviewers when local attestation already signed | Sign locally first; CI's `ai-sdlc-gate.yml (attestation-gate job)` short-circuits | Local sign uses no LLM (pure crypto). **FREE.** |

The single most impactful cost-saving habit: **always sign attestation locally before pushing.** Local sign uses your machine's signing key + a content-hash computation — no Claude API call. CI verifies the signature (also free) and skips its own reviewers. The CI-side review only fires when local attestation is missing — that's the fallback cost.

---

## What changed June 15, 2026

Anthropic introduced a separate monthly **Agent SDK credit** that is allocated alongside (and separate from) your interactive Claude subscription quota:

| Plan | Monthly Agent SDK credit |
|---|---|
| Pro | $20 |
| Max 5x | $100 |
| **Max 20x** | **$200** |
| Team Standard | $20 |
| Team Premium | $100 |
| Enterprise | varies |

The Agent SDK credit applies to:

- The Claude Agent SDK (Python or TypeScript) called from your own apps
- The `claude -p` (also `claude --print`) non-interactive CLI mode
- Claude Code GitHub Actions integrations
- Any third-party app that authenticates via the Agent SDK using your subscription

It does **not** apply to interactive Claude Code (typing in the chat / spawning subagents inside an interactive session) — that still draws from your interactive Max-20x quota.

Unused credit doesn't roll over. Once exhausted, traffic falls through to API-key pay-as-you-go IF you've explicitly enabled overflow charges; otherwise requests stop until the credit refreshes monthly.

**Adopter action required**: claim the credit via the email Anthropic sends to eligible accounts ahead of the cutover. One-time opt-in.

---

## Every supported invocation path

### 1. `/ai-sdlc execute <task-id>` (operator-typed slash command)

**Where it runs**: inside an interactive Claude Code session, started by typing the slash command in the chat.

**Bills against**: your **interactive Max-20x quota**. Same pool as your normal Claude Code chatting + subagent fan-out.

**When to use it**: ad-hoc dispatch of a single backlog task while you're already at the keyboard.

**Cost shape**: each dispatch fans out 1 dev subagent + (up to) 3 reviewer subagents + signing. On a typical task that's roughly 100K–500K tokens of interactive quota.

**Resume on failure**: limited. If the slash command body fails mid-pipeline, the recovery path is a resumed executor under `cli-hierarchy`. See [`recovery-flows.md`](./recovery-flows.md) (filed as AISDLC-273 — pending).

---

### 1b. Continuous autonomous loop

The subscription-only autonomous loop is `cli-hierarchy up` ([`cli-hierarchy.md`](./cli-hierarchy.md)): a planner, a dispatch session and executors, each an interactive Claude Code session billed against your interactive Max-20x quota. The earlier `/ai-sdlc orchestrator-tick` loop and the `cli-orchestrator` cron/daemon path are retired (AISDLC-763).

---

### 2. `ai-sdlc-pipeline execute <task-id> --run --spawner api-key` (headless one-shot)

**Where it runs**: any Node-capable terminal. Does not require Claude Code.

**Bills against**:
- **Pre-2026-06-15**: API-key pay-as-you-go (`ANTHROPIC_API_KEY`)
- **Post-2026-06-15**: $200/mo Agent SDK credit first, then API-key overflow if enabled

**When to use it**:
- Autonomous Bash dispatch from CI / a daemon / a script
- Operators who want headless dispatch without typing into Claude Code
- Any context where you can't / don't want to use the operator's interactive subscription

**Cost shape**: single Node process runs the full Step 0–13 pipeline inline (`executePipeline()`). Step 9 iteration handles up to 2 review→fix rounds within the same session.

**Setup**:

```bash
# Your account must have an API key with subscription access enabled.
export ANTHROPIC_API_KEY="sk-ant-..."

# Install the SDK lazy peer if not already:
pnpm add @anthropic-ai/claude-code

# Run:
node pipeline-cli/bin/ai-sdlc-pipeline.mjs execute AISDLC-NNN --run --spawner api-key
```

The `--run` flag is required to actually execute (default is `--dry-run` for safety).

---

## Billing-safety checklist (AISDLC-352)

Run through this before every autonomous tick session to avoid surprise API-key charges:

1. **Use `--spawner claude` (or rely on the default).**
   Since AISDLC-352, `claude` is the default spawner. The legacy `--spawner claude-cli` inline-manifest path was removed in RFC-0041 Phase 3.3 (AISDLC-377.6); any script that still passes it will be rejected at parse time with `Invalid values: Choices: "mock", "api-key", "claude", "codex"`. Drop the flag (or replace with `--spawner claude`) — see [`docs/operations/claude-cli-spawner-removed.md`](./claude-cli-spawner-removed.md).

2. **Unset `ANTHROPIC_API_KEY` unless you intend to use API-key billing.**
   The orchestrator does not run a failed spawn again on another spawner. A key left in the environment can still be billed in two ways:

   - **The `claude` CLI uses the key.** The `claude` spawner passes your environment to `claude -p`, and Claude Code can use `ANTHROPIC_API_KEY` instead of your subscription.
   - **No `claude` CLI is found.** Where no spawner kind is chosen for it, `defaultSpawner()` picks one. With no `claude` CLI on PATH and `ANTHROPIC_API_KEY` set, it picks the API-key SDK spawner.

   Unsetting the key closes both. When `ANTHROPIC_API_KEY` is set and you run with `--spawner claude`, the CLI emits this warning to stderr:

   ```
   [orchestrator] warning: ANTHROPIC_API_KEY is set but --spawner claude is requested.
   You can still be billed for paid API tokens in two ways: the `claude` CLI can
   use the key instead of your subscription, and the automatic spawner choice uses
   the key when no `claude` CLI is on PATH. To force subscription-only, unset
   ANTHROPIC_API_KEY before running the tick.
   ```

3. **Remove `AI_SDLC_ORCHESTRATOR_SPAWNER_FALLBACK`.**
   The variable has no effect. When it is set to `api-key` and the configured spawner is not `api-key`, the CLI emits:

   ```
   [orchestrator] warning: AI_SDLC_ORCHESTRATOR_SPAWNER_FALLBACK=api-key is set.
   It has no effect: a failed spawn is reported as a failure and is not run again
   on another spawner. Unset the variable.
   ```

---

## Cost optimization patterns

### Pattern 1 — Always sign locally first ⭐ (most impactful)

Local sign costs **zero LLM tokens**. The pre-push hook (`scripts/check-attestation-sign.sh`) detects the per-worktree `.active-task` sentinel + verdict file and auto-signs the DSSE envelope. CI's `ai-sdlc-gate.yml (attestation-gate job)` then accepts the signature and posts `success` — bypassing CI-side reviewers entirely.

Most adopters who watched their bill soar discovered they were signing in CI when they could have signed locally. Wire your dispatch to:

1. Run the dev + reviewers + sign step on the **operator's machine** (or CI runner with subscription auth)
2. Push the signed envelope as part of the PR
3. CI verifies (free) and skips its own reviewers

This is why `/ai-sdlc execute` and `cli-orchestrator start` route the entire Step 0–13 pipeline through the local spawner.

### Pattern 2 — Cap CI fallback to "no API key" (current best practice)

If you do NOT want CI to fall back on API-key reviewers, simply **don't set `ANTHROPIC_API_KEY`** as a repo secret. The CI-side reviewer step will then post `skipped (budget exhausted)` — no LLM call, no cost. PRs without local attestation will still post `ai-sdlc/attestation: failure` (the verifier sees no envelope), so the gate still fires; you just don't get an autonomous fix path.

This is what the dogfood repo currently does. Operators are forced to fix the missing-attestation locally + re-push, which keeps the cost at zero.

**Limitation**: this is a "by absence" guard. A future contributor adds the secret and the cost reappears with no warning. Track AISDLC-N (TBD) for an explicit allowlist mechanism: "only run CI-side reviewers when commit body includes `ai-sdlc-review-fallback: yes`" or similar.

### Pattern 3 — Route bulk dispatch to the SDK credit pool, not interactive

When you have a queue of N tasks to dispatch tonight (e.g. dogfood batch), prefer:

- ✅ `cli-orchestrator start` (uses `claude -p` → SDK credit pool post-cutover)
- ✅ `ai-sdlc-pipeline execute --run --spawner api-key` (uses SDK directly → SDK credit pool post-cutover)
- ❌ Spawning `Agent({subagent_type: "developer"})` from inside an interactive Claude Code session (eats interactive quota — the SDK credit doesn't help)

Tonight's interactive quota is finite. The SDK credit is a separate $200/mo pool. Routing autonomous work to the SDK pool keeps your interactive ceiling free for ad-hoc work + chat.

### Pattern 4 — Track your burn

```bash
# Usage by model and role, from the machine-level usage ledger (RFC-0050):
node pipeline-cli/bin/cli-usage.mjs ingest
node pipeline-cli/bin/cli-usage.mjs report --group-by model --group-by role

# Units used in the current session and weekly windows, and the projected time to the limit:
node pipeline-cli/bin/cli-usage.mjs window

# Tokens and units for one task, split by role:
node pipeline-cli/bin/cli-usage.mjs task DEMO-1

# Watch the orchestrator's burn-down report:
node pipeline-cli/bin/cli-orchestrator.mjs status
```

The usage ledger records the token counts of every Claude Code and Codex session on the machine, with the billing pool each call drew from, and turns them into weighted units and an API-equivalent cost. Record what the provider shows with `cli-usage snapshot --window weekly --used-pct <n>` and `cli-usage allotment` shows your implied allotment over time. See [`usage-ledger.md`](usage-ledger.md) for every report and view. To pick cheaper models for roles where the evidence supports it, see [`model-routing.md`](model-routing.md).

The cost-governance ledger (RFC-0004) is separate and still holds per-dispatch estimates: `ls -la .ai-sdlc/artifacts/_cost/`.

---

## Decision tree

```
                       ┌──────────────────────────────────┐
                       │  Is this an interactive ad-hoc   │
                       │   "do this one task right now"?  │
                       └──────┬────────────────┬──────────┘
                              │ Yes            │ No
                              ▼                ▼
                    ┌───────────────┐  ┌──────────────────────┐
                    │ /ai-sdlc      │  │ Are you OK using API │
                    │ execute       │  │ key billing?         │
                    │ (interactive) │  └──┬───────────────┬───┘
                    └───────────────┘     │ Yes           │ No
                                          ▼               ▼
                              ┌─────────────────┐  ┌──────────────────┐
                              │ Single task?    │  │ /ai-sdlc execute │
                              └──┬───────────┬──┘  │ (interactive)    │
                                 │ Yes       │ No  │ OR cli-orch start│
                                 ▼           ▼     │ (uses claude -p) │
                    ┌─────────────────┐  ┌────────────────────────────┐
                    │ ai-sdlc-pipeline│  │ cli-orchestrator start     │
                    │ execute --run   │  │ (autonomous loop)          │
                    │ --spawner api-  │  │                            │
                    │ key             │  │                            │
                    └─────────────────┘  └────────────────────────────┘
```

For CI: always sign locally first. CI-side review is fallback, not primary.

---

## Common questions

**Q. I'm on Pro, can I run `cli-orchestrator start` autonomously?**

Yes — same architecture, just smaller credit pool ($20/mo). One dispatch consumes ~$0.50–$2 of credit; budget accordingly.

**Q. Does `ai-sdlc-pipeline execute --spawner claude-cli` use the SDK credit?**

The `claude-cli` spawner was removed in RFC-0041 Phase 3.3 (AISDLC-377.6) and is no longer a valid `--spawner` choice — see [`docs/operations/claude-cli-spawner-removed.md`](./claude-cli-spawner-removed.md). For subscription billing without an interactive operator session, use `--spawner claude` (shell-out to `claude -p`, draws Agent SDK credit pool). For interactive-quota dispatch with zero incremental cost, use `cli-hierarchy up` (the tick and dispatch-worker commands are retired, AISDLC-763).

**Q. My CI is silently skipping reviewers — is that a problem?**

It means your repo's `ANTHROPIC_API_KEY` secret is unset (or your local attestation IS valid). Check `gh pr checks <pr>` — if you see `Post Review Results: skipped (budget exhausted)`, that's the fallback declining. If you ALSO see `ai-sdlc/attestation: failure`, the local attestation is missing too — the PR is blocked. Sign locally + re-push.

**Q. How do I know which spawner ran a given dispatch?**

The dispatch envelope at `.ai-sdlc/attestations/<head-sha>.dsse.json` includes a `harness` field per reviewer verdict. The orchestrator's `events.jsonl` records the spawner kind per `OrchestratorDispatched` event.

**Q. Can I mix-and-match (dev via subscription, reviewers via API key)?**

Not today — the spawner choice is per-dispatch, not per-step. If this matters, file an ask. RFC-0010 §13 (HarnessAdapter) is the place this would land.

---

## See also

- [`pipeline-cli/docs/spawner.md`](../../pipeline-cli/docs/spawner.md) — engineer-facing reference for the `SubagentSpawner` interface, custom spawner howto, and per-spawner contract details
- [`docs/operations/cli-hierarchy.md`](./cli-hierarchy.md) — high-level operator workflows
- [`docs/operations/cli-hierarchy.md`](./cli-hierarchy.md) — `cli-orchestrator` setup + monitoring
- [`docs/operations/claude-cli-spawner-removed.md`](./claude-cli-spawner-removed.md) — RFC-0041 Phase 3.3 (AISDLC-377.6) `--spawner claude-cli` removal & migration breadcrumb
- [`spec/rfcs/RFC-0012-shared-pipeline-core.md`](../../spec/rfcs/RFC-0012-shared-pipeline-core.md) — Tier 1 vs Tier 2 architectural rationale
- [`spec/rfcs/RFC-0010-parallel-execution-worktree-pooling.md`](../../spec/rfcs/RFC-0010-parallel-execution-worktree-pooling.md) §14 — subscription scheduling + token-budget governance

---

*Last updated: 2026-05-17 (AISDLC-353; the orchestrator-tick loop it added was retired by AISDLC-763).*
