---
id: RFC-0060
title: Open source seams for scheduling LLM workers across machines
status: Approved
lifecycle: Signed Off
author: 'Dominique Legault'
created: 2026-10-28
updated: 2026-12-28
targetSpecVersion: v1alpha1
requires: []
assumes: [RFC-0051, RFC-0059]
requiresDocs: []
---

# RFC-0060: Open source seams for scheduling LLM workers across machines

**Status:** Signed Off, Engineering + Operator. All ten Open Questions answered 2026-12-24: OQ-1 to OQ-9 by the planner (DEC-0623 to DEC-0631), OQ-10 by the operator (DEC-0581).
**Lifecycle:** Signed Off
**Author:** Dominique Legault
**Created:** 2026-10-28
**Updated:** 2026-12-28
**Target Spec Version:** v1alpha1

## Summary

> **Scope narrowed 2026-12-24 (DEC-0628).** This RFC was titled "Distributed LLM-worker scheduler for multi-machine multi-tenant concurrent dispatch". Under the boundary rule (DEC-0487), keeping tenants apart, sharing claims between machines and showing several machines in one view are outside open source. This repository delivers the seams a coordinator plugs into: the dispatch board, the scheduler hook and an optional claim extension.

Today's dispatch patterns (in-session, `cli-orchestrator` subprocess, N sibling sessions)
are single-machine and lifecycle-coupled. This RFC scopes a scheduler that places tasks
on LLM workers across laptops, VMs and Codespaces, for several humans in one org, while
keeping subscription billing primary. API tokens were first framed as overflow; there is no
automatic routing to them (OQ-10, DEC-0581). It records the problem,
the component shape, the industry comparison, a four-phase plan and ten Open Questions.
It is a Draft: no design is decided and no implementation task is filed.

## Motivation

The operator needs:

1. **Observability**: real-time visibility into issue development across all in-flight work.
2. **Subscription billing primary**: the pipeline runs inside Claude Code sessions; API tokens are overflow (as first stated; OQ-10 answered that work does not move to them automatically).
3. **Multi-dimensional concurrency**: N sessions per laptop (resource-aware: CPU, memory, disk), N laptops per human, N humans per org, N VMs, N Codespaces, mixed billing tiers.
4. **Resource monitoring**: per-host telemetry feeds admission; do not dispatch while a host is under pressure.
5. **Subscription burndown optimization**: per-user weekly quota tracking, burn-rate projection and pacing, aiming at near-full use by the end of the quota window.
6. **Advanced scheduling**: affinity (reviewers on the operator's session for escalation, long dev tasks on idle capacity), fair-share across users, cost-aware routing (as first stated; see OQ-4 and OQ-10).

The three existing patterns do not address items 3 to 6.

## Goals

- Define which parts of scheduling across machines are open source, and the seams a coordinator outside this repository plugs into.
- Define the issue-state contract that keeps task state with the ticket, not in a scheduler-private queue.
- Outline four phases so each can be tasked after sign-off.

## Non-Goals

- Choosing an implementation, a hosting vendor or a queue technology.
- Keeping tenants apart, recovering a task from a lost machine, a placement engine, and a view across machines (OQ-4, OQ-6, OQ-7, OQ-8).
- Moving work to pay-per-use API billing automatically when the subscription is nearly used up (OQ-10).
- Per-phase task breakdown (deferred until sign-off).
- Changing the single-machine hierarchy of RFC-0051 or the ephemeral executors of RFC-0059.

## Proposal (sketch, undecided)

### Tier boundary

The distributed scheduler concerns (multi-tenant SaaS, regional sharding, cross-machine
coordination, subscription burn pacing) belong in the enterprise tier (`ai-sdlc-enterprise`
sibling repo). The OSS scope of this repo is bounded to:

- the board's tracker contract and its GitHub Issues, Jira and Linear adapters (RFC-0065 OQ-3, DEC-0497);
- the `IssueStateAdapter` claim contract, as an optional extension of the RFC-0065 contract, with code added only with its first implementation (OQ-1);
- the single-machine hierarchy of RFC-0051 and RFC-0059, with Backlog.md, which stays single-machine;
- the scheduler hook, through which a plugin adds work to the board (OQ-2);
- no Layer 2 cache.

Outside open source: other tracker adapters; the Layer 2 cache; the multi-machine fleet registry;
tenant separation; shared claims and leases; regional sharding; the observability dashboard across
machines. Any placement engine would be too (OQ-4).

> **See also [RFC-0065](RFC-0065-native-tracker-issue-execution.md) (2026-12-13).** The operator
> resolved RFC-0065 OQ-3 (DEC-0497): the board's adapter contract and the GitHub Issues, Jira
> and Linear adapters are open source, in this repository. The enterprise scope listed above
> was amended to match on 2026-12-24.

> **See also RFC-0066 (2026-12-12).** The operator's boundary rule (DEC-0487): a feature is
> enterprise when it is collaborative across a team, or when it needs server-side resources
> that cost money. Under it the single-operator local desktop app of RFC-0066 is open source
> (DEC-0488).

### Three layers

1. **Layer 1, issue state**: state lives with the issue, inside the ticket-system adapter, so it is shared by construction across machines and developers. The scheduler is agnostic to the tracker.
2. **Layer 2, scheduler / cache**: placement engine, worker registry, subscription ledger, optional local cache of tracker state.
3. **Layer 3, worker**: a Claude Code session plus a resource agent that pulls tasks, reports capacity and runs the Step 0-13 pipeline.

### IssueStateAdapter contract (draft)

Write: `setStatus(issueId, status, currentStep, lastHeartbeat)`, `attachWorkResult(issueId, prUrl, commitSha)`, `claimByWorker(issueId, workerId)` (atomic, prevents double dispatch), `releaseClaim(issueId)` (worker death).
Read: `listClaimedByWorker(workerId)`, `listUnclaimedReady()` (the frontier), `getStatus(issueId)`.

If state lives in the tracker, the scheduler may need no queue of its own; the adapter is the substrate and any database is an optional cache.

## Component Diagram

The scheduler service (Layer 2) in this diagram is outside open source.

```mermaid
flowchart LR
  subgraph Operator
    CLI[Operator CLI / dashboard]
  end
  subgraph Scheduler["Scheduler service (Layer 2)"]
    PE[Placement engine<br/>affinity + resource fit + burn pacing]
    WR[Worker registry]
    LG[Subscription ledger]
    OB[Observability API]
    CA[(Optional cache)]
  end
  subgraph Tracker["Ticket system (Layer 1)"]
    IA[IssueStateAdapter]
    TS[(Backlog.md / GitHub / Jira / Linear)]
  end
  subgraph Host["Worker host (Layer 3)"]
    RA[Resource agent<br/>CPU / mem / disk]
    W1[Claude Code worker 1]
    W2[Claude Code worker N]
  end
  CLI --> OB
  PE --> IA
  IA --> TS
  PE <--> WR
  PE <--> LG
  PE --- CA
  W1 -- claim / heartbeat --> IA
  W2 -- claim / heartbeat --> IA
  RA -- capacity --> WR
  W1 --> RA
  W2 --> RA
  OB --> WR
  OB --> IA
```

## Industry Comparison

| System | Lesson |
|---|---|
| Kubernetes pod scheduler | Worker registry, declarative resource model, eviction on pressure |
| HashiCorp Nomad | Multi-region, multi-cloud, heterogeneous scheduler; gossip-based discovery |
| Slurm (HPC) | Per-user fair-share and backfill; maps directly to subscription-burn optimization |
| AWS Batch / Karpenter | Cost-aware scheduling; maps to mixed subscription / API billing |
| Sidekiq Enterprise / Celery | Distributed task queues, multi-worker multi-host |
| GitHub Actions self-hosted runners | Pull-based worker registration, label-based routing |

## Velocity Impact (DEC-0048)

None at Draft: this RFC adds a document only. Each phase must state its own velocity
impact before sign-off; a phase that adds a gate on the dispatch path must show it
removes more waiting than it adds.

## Implementation Plan (outline; task breakdown deferred until sign-off)

| Phase | Outline |
|---|---|
| 1 | Single-host worker pool with capacity awareness: host telemetry agent and admission filter |
| 2 | The claim extension of the tracker contract, with its first implementation. Machines pull on the dispatch tick through the scheduler hook; registration belongs to the plugin (OQ-1, OQ-2) |
| 3 | Subscription-burn pacer: per-user ledger, projection and adaptive throttling |
| 4 | One-machine view in open source: the desktop app and `cli-logs`. A web view across machines and people is outside open source (OQ-8) |

No tasks are filed for any phase until all ten OQs are resolved and the RFC is signed off.

## Backward Compatibility

An adopter who configures nothing sees RFC-0051 and RFC-0059 behavior unchanged. With
`scheduler.url` unset, the hook reads `config.json` once, loads no module and writes nothing.
With it set, the coordinator only adds tasks to the dispatch board; executors still claim from
the board and from nowhere else. The board's format is therefore a promise to scheduler plugins,
and a breaking change to it needs a migration (OQ-9, DEC-0631).

## Open Questions

OQ-1 to OQ-9 were answered by the planner on 2026-12-24 (DEC-0468), each on a passing evidence
ledger. OQ-10 was answered by the operator on 2026-12-24 (class c, DEC-0581).

### OQ-1: IssueStateAdapter contract and tracker support

What is the `IssueStateAdapter` contract, and which trackers does v1 support? This
reframes the original "managed vs self-hosted queue substrate" question: if state lives
with the issue, a separate queue substrate may be unnecessary. Candidates: Backlog.md
(single-file, collapses under concurrent multi-machine writes), GitHub Issues (labels,
Projects v2 fields, comments), Jira (rich, heavy), Linear (GraphQL, webhooks), fizzy.do
(free, less mature). Latency requirements and any residual queue substrate fall under this
question.

**Resolution (2026-12-24, full rubric): the claim contract stays open source as an optional extension of the RFC-0065 tracker contract, for the GitHub Issues, Jira and Linear trackers of DEC-0497. Backlog.md stays single-machine. Code comes only with the first implementation.** (DEC-0623)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0623.json`.
Requirement: the contract was offered to outside authors, and Product endorsed keeping state behind it.
**Counter-argument:** nothing in open source would call these methods, so dropping them is simpler. Dropping withdraws a public offer, while keeping costs no code until it is needed.
**Depends on:** the RFC-0065 contract (undefined in code, its phase 2); the claim extension (undefined, phase 2 here, held by Product's condition 1). An atomic claim on GitHub is unproven: its API does not generally support conditional writes.
**Check:** someone outside this repository wants to implement it. Falsified if phase 2 is tasked and nobody has asked; dropping it then goes to the operator.
**Provisional:** until Alexander Kline (Product Authority) confirms.

### OQ-2: Worker registration protocol

Pull or push; long-poll or SSE. Workers may register by claiming issues in the tracker
rather than with a separate scheduler.

**Resolution (2026-12-24, full rubric): pull, on the dispatch tick, through the shipped scheduler hook. Registration and tokens belong to the scheduler plugin.** (DEC-0624)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0624.json`.
Requirement: machines need work without an open port, and the hook already ships.
**Counter-argument:** a tick is slower than a held-open stream. A task waits up to one tick, 30 seconds on a busy board, which is small beside a coding task.
**Depends on:** the `scheduler` block in `config.json`, the `SchedulerPlugin` type and `scheduler-hook-events.jsonl` (exist); a scheduler plugin (none ships here).
**Check:** one tick of delay is acceptable. Falsified if a pilot needs faster starts.
**Provisional:** until a security reviewer confirms, for plugin tokens.

### OQ-3: Per-user subscription quota source

Anthropic billing API access, operator-configured, or inferred from token usage.

**Resolution (2026-12-24, full rubric): the account usage endpoint stays the only source, and a missing figure reads "unknown", never zero.** (DEC-0625)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0625.json`.
Requirement: pacing needs the provider's own percentage.
**Counter-argument:** the endpoint is not documented and may change. The alternatives are guesses beside it; the token ledger estimate is the fallback if it is withdrawn.
**Depends on:** `budget.ts`, `usage.json` and the `BUDGET` status line (exist); a Linux credential reader (undefined, not decided here, class (c)).
**Check:** every machine on one account sees the same percentage. Falsified if two read different numbers at the same time.
**Provisional:** until a security reviewer confirms, for any new credential reader.

### OQ-4: Placement policy

Capacity-fit versus fair-share-with-backfill; affinity rules.

**Resolution (2026-12-24, full rubric): no placement engine is built. Machines claim work, and each tick records which limit applied.** (DEC-0626)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0626.json`.
Requirement: Product's push-back: no policy engine until an eval shows claim-based dispatch failing.
**Counter-argument:** whoever polls first can take a shared queue. No team runs this yet, and the record is the evidence that would reopen the question.
**Depends on:** the `winner` field in `executor-cap.ts` (exists); its per-tick history (undefined, a task is owed); the eval (undefined).
**Check:** Product's 90 days run from 2026-11-02. Falsified if Product counts from a formal phase 1 start, which was never recorded.
**Provisional:** until Alexander Kline (Product Authority) confirms.

### OQ-5: Resource telemetry agent

Separate process or piggybacked on the worker.

**Resolution (2026-12-24, full rubric): load is measured inside the dispatch process, as shipped. A scheduler plugin may report its own figures. Nothing new is built in open source.** (DEC-0627)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0627.json`.
Requirement: a full machine must refuse work; that check already runs.
**Counter-argument:** if machines only claim work, a central copy of their load has no reader. Open source sends none, so nothing is built for it.
**Depends on:** `systemResourceSnapshot` and `executorCap` (exist). When memory cannot be read the memory check is skipped, and nothing reports that today.
**Check:** memory and load predict trouble without disk. Falsified by a run that fails on a full disk while the limit still allowed work.

### OQ-6: Multi-tenant isolation

One queue per org, per user, or shared with priority classes. The tracker's own
project / workspace boundaries may be the isolation primitive.

**Resolution (2026-12-24, full rubric): keeping tenants apart is outside open source. One board per project per machine, with no tenant field.** (DEC-0628)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0628.json`.
Requirement: it applies the boundary rule (DEC-0487).
**Counter-argument:** adding a tenant id later is harder than adding it now. The hook runs once per roster, so a plugin can tie each roster to its tenant without a field on the board.
**Depends on:** the per-checkout board directory and the scheduler hook (exist); the narrowed title, goals and scope (this change). Nothing in open source notices if two customers' projects share one scheduler setting.
**Check:** no open source user needs several people on one board. Falsified by a team sharing one build machine without the enterprise package.
**Provisional:** until a security reviewer confirms.

### OQ-7: Failure model

Re-queue on worker death, cap on retries, or operator-only re-dispatch.

**Added 2026-12-24 from RFC-0044 OQ-4 (DEC-0618), not settled by the answer below:** two machines
can push to one branch or start the same task, and a claim is safe on one file system only. The
lease push refuses to overwrite an unexpected remote commit, which is a partial safeguard. Any
multi-machine phase must state how it handles this push race before it is tasked.

**Resolution (2026-12-24, full rubric): the shipped local retry rules stay. Recovering a task from a lost machine is outside open source.** (DEC-0629)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0629.json`.
Requirement: it applies the boundary rule (DEC-0487).
**Counter-argument:** one person with two machines is not a team, yet gets no recovery. Open source shares no claim between machines, so a second machine has nothing to take over.
**Depends on:** the retry cap, `stall.ts` and the pane-exit signal (exist); a shared claim with a lease (outside open source).
**Check:** no open source user needs a task recovered across two machines. Falsified by an adopter who asks.

### OQ-8: Observability surface

Extend the existing TUI, a web dashboard, or both.

**Resolution (2026-12-24, full rubric): split by audience. The desktop app and `cli-logs` show one machine in open source; a web view across machines and people is enterprise. There is no terminal screen.** (DEC-0630)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0630.json`.
Requirement: it applies the boundary rule (DEC-0487); the existing TUI the question names was removed.
**Counter-argument:** one person with two machines is not a team and sees them separately. A combined view needs something both machines can reach, and nobody has asked for it.
**Depends on:** `desktop-app/`, `control-service/` and `cli-logs` (exist); the phase 4 wording (this change).
**Check:** one person with several machines does not need a combined view. Falsified by an open source user with two machines who asks for one.
**Provisional:** until Alexander Kline (Product Authority) and Morgan Hirtle (Design Authority) confirm.

### OQ-9: Backward compatibility

Whether the existing Dispatch Board remains as an offline fallback.

**Resolution (2026-12-24, full rubric): the board stays the only place executors claim from, on every tier. A coordinator only adds tasks to it.** (DEC-0631)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0631.json`.
Requirement: Product's condition 2: an adopter who configures nothing sees no change.
**Counter-argument:** offline, two machines could start the same task. Stopping all local work whenever the network drops would be worse.
**Depends on:** the board, the scheduler hook and its tests (exist); the Backward Compatibility section (this change); a test with a real plugin installed (undefined here).
**Check:** the hook is the only place scheduler code touches the default path. Falsified by a changed board after a tick with no scheduler configured.
**Provisional:** until Alexander Kline (Product Authority) confirms.

### OQ-10: Cost-pool routing

Policy for subscription-near-full routing to API workers and for throttling when the API
budget is low.

**Resolution (2026-12-24, operator, class c): no automatic routing. Near the limit, work holds until the reset or an operator override. With no API path, throttling on a low API budget is moot (option a).** (DEC-0581)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0581.json`. The record holds the operator's choice and no rationale; the requirement, counter-argument and check below come from the evidence ledger.
Requirement: software must not start spending money because the subscription runs short; `CLAUDE.md` forbids a silent fall back to `ANTHROPIC_API_KEY` billing.
**Counter-argument:** a deadline can be worth more than the API cost, and the Motivation asked for overflow. Opt-in overflow can be added later; money spent by mistake cannot be recovered.
**Depends on:** the pacer that holds new claims, `resume --budget` and `budget-override.json` in `budget.ts` (exist); overflow routing, its spending cap and a reader of the API account's remaining budget (do not exist and are not to be built under this answer). The answer covers routing at the limit only: `defaultSpawner()` still bills an API key when no `claude` CLI is found and `ANTHROPIC_API_KEY` is set, and Claude Code can use a key left in the environment instead of the subscription. `docs/operations/billing-and-cost-optimization.md` still warns of a silent paid retry that the code now treats as a no-op (correction owed).
**Check:** waiting costs less than paying. Falsified if the operator names work that lost more from a hold than its API price.

## References

- RFC-0051 (session hierarchy), RFC-0059 (ephemeral executors), RFC-0041 section 4.1 (billing).
- Backlog task AISDLC-461 (this RFC) and AISDLC-462 (tmux N-pane wrapper, now superseded in practice by the hierarchy RFCs).
- Enterprise draft: `ai-sdlc-enterprise/backlog/drafts/draft-1`.

## Sign-Off

All ten OQs are answered, several provisionally. Engineering and Operator signed on 2026-12-28. Product confirms the final text before its sign-off covers more than direction.

| Role | Owner | Status | Date |
|---|---|---|---|
| Engineering | Dominique Legault | ✅ Signed (on the operator's instruction of 2026-12-28; answers marked provisional stay provisional) | 2026-12-28 |
| Operator | Dominique Legault | ✅ Signed (on the operator's instruction of 2026-12-28; answers marked provisional stay provisional) | 2026-12-28 |
| Product | Alexander Kline | ✅ Signed (approved in direction, one push-back, three conditions) | 2026-11-24 |
| Design | | pending | |

### Product review (2026-11-24)

**From:** Alexander Kline, Head of Product Strategy. **Disposition:** Approved in direction, with one push-back and three conditions. Scope is the open-source tier; the enterprise RFC-0001 is signed separately. This signs direction only. The RFC makes itself eligible for sign-off once all ten Open Questions are resolved, and Product confirms the final text then.

Product endorses keeping task state in the tracker, behind the `IssueStateAdapter` contract, and a bounded open-source scope. Cost is an execution property, and treating subscription burn as a first-class budget fits that. The plan also keeps the diagnosis (OQ list) separate from the solution (four phases), which lets each phase be judged on its own evidence.

**Push-back.** OQ-4 (affinity, fair-share, backfill) and OQ-10 (cost-pool routing) describe a placement engine that decides who works on what. Workers claiming from the tracker is plumbing. A policy engine on top is routing, and it should not be built until an eval shows claim-based dispatch failing.

**Conditions.**

1. Phase 2 and later are tasked only after Phase 1 has run for 90 days and the result is recorded in this RFC, showing that single-host capacity was the binding constraint.
2. An adopter who configures nothing sees RFC-0051 and RFC-0059 behavior unchanged. The adapter contract is optional, and the RFC states this degenerate case in its compatibility answer (OQ-9).
3. The burn pacer ships in shadow mode first, reporting projected against actual quota use, and every phase reports scheduler overhead per dispatched task before it is promoted.

## Revision History

| Version | Date | Change |
|---|---|---|
| v0.1 | 2026-10-28 | Draft: problem, component diagram, comparison, four-phase outline, ten unresolved OQs. |
| v0.2 | 2026-11-24 | Product sign-off (Alexander Kline): approved in direction with one push-back and three conditions. Lifecycle unchanged. |
| v0.3 | 2026-12-24 | OQ-1 to OQ-9 answered by the planner (DEC-0623 to DEC-0631); OQ-10 stays open for the operator (DEC-0581). Title, goals and scope narrowed to the open source seams (DEC-0628); tier lists amended to RFC-0065 OQ-3 (DEC-0497); phases 2 and 4 reworded; Backward Compatibility section added; the push race named under OQ-7 (DEC-0618). |
| v0.4 | 2026-12-25 | OQ-10 answered by the operator on 2026-12-24 (DEC-0581): no automatic routing to paid API billing. Summary, Motivation notes, Non-Goals and sign-off note updated. Lifecycle unchanged. |
