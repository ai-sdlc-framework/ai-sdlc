---
id: RFC-0064
title: Workflow gap watchdog, a fallback that does not run inside what it watches
status: Signed Off
lifecycle: Signed Off
author: 'Dominique Legault'
created: 2026-12-06
updated: 2026-12-06
targetSpecVersion: v1alpha1
requires: []
assumes: [RFC-0051, RFC-0054, RFC-0058, RFC-0059]
runtimeEvidence: []
requiresDocs:
  - operator-runbook
---

# RFC-0064: Workflow gap watchdog, a fallback that does not run inside what it watches

**Status:** Signed Off, Engineering + Operator (v0.2, 2026-12-06): all six Open Questions resolved by operator walkthrough through the decision rubric. OQ-1: the watchdog is its own launchd job per repository, every 30 seconds. OQ-2: a closed catalogue of four repairs, restarts on a bad liveness signal and a daily `restart --all` as a stopgap; the repair catalogue and the RFC-0063 mitigation list stay two lists, and the requeue repair pauses under a board hold. OQ-3: a desktop notification always, plus a chat webhook when configured. OQ-4: a limit per row set by rule, the restart at 05:00 local, and `pr-hold --until` for a PR expected to wait. OQ-5: the planner loop is driven by the watchdog report. OQ-6: one watchdog per repository.
**Lifecycle:** Signed Off (Engineering + Operator, 2026-12-06; Product and Design pending)
**Author:** Dominique Legault
**Created:** 2026-12-06
**Updated:** 2026-12-06
**Target Spec Version:** v1alpha1

> Draft from the operator's direction of 2026-12-06, given in the planner session after a
> dispatch stall of about 68 hours: "develop a loop and possibly a dynamic workflow that
> will mirror the existing workflow, notice the gaps in our workflow and patch them so
> nothing gets dropped between the chairs ... one single gap can stop the workflow from
> running smoothly and there isn't anything there to fall back on when it does. This is
> that fallback." The operator also proposed a periodic restart of the hierarchy as a
> stopgap while root causes are fixed. The facts below come from five read-only
> investigations of `main` and of the board state on 2026-12-06; inferences are marked.
> The six Open Questions were walked with the operator one at a time through the decision
> rubric and are resolved (2026-12-06); each resolution is recorded under its question.

## Summary

The session hierarchy (planner, dispatch host, executors, reconcile scheduler, webhook
forwarder) already has about fifteen detectors and repairers. Between 2026-12-03 and
2026-12-06 ten failures got past them. The investigations found one pattern behind most
of them: **each safety net runs inside the component it is meant to catch, or reports
through it.** Checks run inside the tick; reports are delivered by the dispatch host; the
only watcher of the host waits for a condition that only a tick can create; every notice
ends at the planner session, including notices about items the planner itself holds.

The specific defects are filed as tasks (AISDLC-1507, AISDLC-1514 to AISDLC-1519). This
RFC proposes what no single task can provide:

1. a **hand-off table**: one declared list of every hand-off in the workflow, with its
   marker, its owner, how long it may sit and its fallback;
2. a **gap watchdog** that runs outside the tick, the host and the scheduler, checks every
   row of the table and the liveness of every component, and keeps its own record;
3. **three outcomes** for each gap: a known safe repair, a pushed report, or an escalation
   that is re-raised until closed;
4. a **channel above the planner** for gaps the planner cannot receive or is itself holding;
5. a **planner loop** that reads the watchdog's report, handles gaps that need judgment and
   files an automation task for each new kind of gap;
6. a **scheduled restart** of the hierarchy as a stopgap, in the one form the evidence
   shows to be safe.

## Motivation

### The failures of 2026-12-03 to 2026-12-06

| # | Failure | Why nothing caught it |
|---|---------|-----------------------|
| a | The dispatch host session changed directory into `.worktrees/aisdlc-1499`; every host tick was refused for about 68 hours | The tick resolves the board from the working directory; the tick-failure escalation makes the same call and failed the same way. The heartbeat recorded `failing`, shown only by `status` (AISDLC-1514) |
| b | The scheduler fallback ran no ticks for the same period although the scheduler process was alive | The fallback fires only when the queue is non-empty (`host-liveness.ts:115-117`); briefs enter the queue only inside a tick (`dispatch-loop.ts:1184`). The last queued task was claimed at 20:52Z on 12-03 and the fallback then did nothing. Twelve briefs written on 12-04 waited until the host was restarted |
| c | The webhook forwarder was broken by an orphaned hook (6,892 failed deliveries) | The health check and its repair run only inside the tick (AISDLC-1516) |
| d | A done verdict left a claim holding the only executor slot for 69 hours | The reaper skips a claim that has a verdict; drain-stall needs an idle executor (AISDLC-1518) |
| e | A reenter was lost without a report | It lost the reconcile lock race and is never retried (AISDLC-1518) |
| f | Reenter lines ran on another project's dispatch host | One plugin store per machine; the reenter queue has a fixed key that any host drains without checking the sender (AISDLC-1517) |
| g | A usage-limit stop moved AISDLC-1406 to `failed/`; it never resumed, and its worktree with about 20 uncommitted files was removed | The verdict named no cause, so it was escalated once and never re-raised (AISDLC-1515); the sweep force-removes a failed task's worktree after 6 hours (AISDLC-1519). The removal time is inferred; no log survives |
| h | `judgment: DOWN` since 12-03 | Computed only inside `status`; nothing else reads it |
| i | PR #3299 held for the planner for 49 hours | Repeat notices go only to the planner, the session holding it; nothing escalates above the planner |
| j | Executor cap 0 from load headroom, no report | The cap is shown only by `status`; spawn returns silently |

Two further findings are not failures of one hand-off but of the system over time:

- **State goes stale and only a restart clears it.** The host's working directory, the
  scheduler process (started 2026-11-30, older than the build on disk; a stale scheduler
  killed executors in AISDLC-1272) and the webhook receiver are reset only by
  `cli-hierarchy restart --all` or a full `down`. `up` and a single-session restart leave
  the scheduler and the receiver running.
- **Disk state grows without bound.** `reconcile.log` is 377 MB; the board holds 6,652
  escalation files, 1,110 handoff files and 412 session files; 430 local `ai-sdlc/*`
  branches exist, 428 with no worktree.

### Single points of failure

1. **The dispatch host session**: the only delivery path for wakes, tick reports and
   escalations.
2. **The reconcile scheduler**: the only watcher of the host. Nothing restarts it; its tick
   output is discarded (`cli/dispatch.ts:655`).
3. **The planner session**: every notifier ends there (`planner-notify.ts:89-95` throws
   with no running planner), and it shares the subscription quota with the executors.
4. **A person running `status`**: judgment liveness, the executor cap, held-for-planner and
   scheduler stall are pull-only.
5. **The tick**: it hosts the webhook, drain-stall, stuck-PR, canary and sweep checks.

Fallbacks that exist on paper are not running: the desktop stall notice
(`stall-notice.ts`) has no installed job, and the 30-minute planner wake kept by DEC-0401
was a session cron job deleted on 2026-11-11 on the operator's instruction "stop the
scheduled task", with no decision event recording it. An hourly `/loop` the planner started
on 2026-11-30 was later stopped. The planner launch list disallows CronCreate, CronDelete
and CronList (AISDLC-1151); ScheduleWakeup is not on it.

### Decisions this RFC must respect

- **DEC-0392** (event-driven liveness): no claim is restarted from zero on elapsed time.
  This RFC watches whether components are alive and reports items by age; it does not
  reap a claim by age. The scheduler's host-watch is already a timer of this kind
  (AISDLC-1096).
- **DEC-0401** (planner wake): "The wake stays; every gap it catches by hand is filed as an
  automation task; the job is deleted only once consecutive wakes find nothing to do."
  The decision is answered, so its timebox (2026-12-08T17:37Z) has no effect: the timebox
  code skips an answered decision. See OQ-5.
- **DEC-0455**: session rotation is done only by each session's hooks module.
- **DEC-0211, DEC-0263**: dispatch may restart executors whose state is unknown or idle.
- Operator ruling of 2026-10-28: a full `down` is an operator action from outside the
  roster. Operator requirement in AISDLC-1448: no unrecorded state is lost to a clear or
  restart.

## Goals

1. Every hand-off in the workflow is declared once, with an owner and a fallback; adding a
   workflow step without a row fails a check.
2. No single component's failure stops detection: the watcher of each component does not
   depend on that component, and the watchdog itself is watched.
3. Every detected gap ends in a repair, a pushed report or a standing escalation; none
   ends in a line that only a manual `status` shows.
4. A gap the planner cannot receive, or holds itself, reaches the operator.
5. Every repair and every removal is recorded in an append-only log.
6. The stopgap restart, if adopted, never loses running work or unrecorded state.

## Non-Goals

- Replacing the fixes in AISDLC-1507 and AISDLC-1514 to AISDLC-1519; a gap that can be
  deleted at its source is deleted there, not watched (five-step algorithm, DEC-0090).
- Restarting a claim from zero by age (DEC-0392).
- Flow KPIs and accountability for throughput, which the Draft flow-KPI RFC (PR #3299)
  covers. That draft gives operator-dispatch a model as KPI owner; how its mitigations and
  this RFC's repairs share one catalogue is noted under OQ-2.
- Multi-machine scheduling (RFC-0060).

## Proposal

### The hand-off table

A single declared table (code, not prose) lists each hand-off. The watchdog, `status` and
the docs are generated from or checked against it.

| Hand-off | Marker | Owner | Pending when | Fallback today |
|----------|--------|-------|--------------|----------------|
| Brief to queue | `briefs/*.md` not summarised | tick | a brief exists with tasks not on the board | none (failure b) |
| Queue to claim | `queue/<id>.dispatch.json` | tick, executor | queued work, free cap | scheduler host-watch; drain-stall |
| Claim to verdict | `inflight/<id>.state.json` | executor | claim with no live executor, or with a verdict already written | idle-with-claim reap; pane-exited; none for a claim with a verdict (failure d) |
| Verdict to dispatch | `done/` or `failed/` verdict | host | verdict not consumed | verdict watch |
| Failed verdict to retry or escalation | `failed/<id>` | host, planner | failed with a requeueable cause, or escalated and unanswered | one escalation, never re-raised (failure g) |
| PR to merge | `landing/<pr>.json` | reconcile | open PR with no progress | reconcile route, aging |
| PR held for planner | landing record `route-to-planner` | planner | held beyond its limit | repeat notice to the same planner (failure i) |
| Merge to landed | `landed` message or reconcile pass | reconcile | merged PR, task not completed on `main` | reconcile pass |
| Control line (reenter) | sent record, reply | host | sent with no result reply | none (failure e) |
| Escalation to answer | `escalations/*.json` | planner, operator | unanswered beyond its limit | none |
| Worktree to removal | sweep disposition | tick | eligible and not removed; kept for unsaved work | tick sweep |
| Component liveness | host tick time, scheduler pid and build, webhook deliveries, judgment records, executor cap | each component | stale, dead, old build, failing, cap 0 with queued work | host-watch for the host only |
| Disk growth | log and board directory sizes | none | above a declared size | none |

Per-row time limits are OQ-4.

### The gap watchdog

A small deterministic process, with no model, started by the operating system's job
scheduler and not by the host, the tick or the scheduler. It:

- takes the board directory as an explicit argument and never resolves it from a working
  directory;
- on each run evaluates every row of the table and writes one report file
  (`watchdog-report.json`) and an append-only `watchdog.jsonl`;
- treats "any row pending" as the trigger for a fallback tick, replacing the
  queue-only condition in `host-liveness.ts`;
- records its own run time; the tick and `status` read that time and report a stale
  watchdog, so each of the two watches the other.

Where it runs is OQ-1. Whether one instance serves one repository or the machine is OQ-6.

### Outcomes

Each gap kind maps to exactly one of:

1. **Repair**: a named, idempotent action from a closed catalogue (run a fallback tick;
   requeue a claim whose executor is gone; rebuild the webhook forwarder; retry a control
   line that lost a lock), or a restart of a component whose liveness row is bad (stale,
   dead, old build, failing), as resolved in OQ-2. Every repair is logged and reported after
   the fact.
2. **Report**: one pushed message to the planner per distinct gap, repeated on a declared
   interval while the gap stays open. Pane text and `status` lines are not reports.
3. **Escalation**: a decision-catalog entry or escalation file that is re-raised until it
   is answered, and that moves to the channel above the planner when the planner is the
   holder, is not running, or has not acted within the row's limit.

Which gap kinds may be repaired without a person is OQ-2.

### The channel above the planner

A delivery path that does not depend on any hierarchy session or on the subscription
quota. Candidates and the choice are OQ-3. The `stall-notice` code, which has no installed job,
and the launchd installer of the webhook forwarder are the existing pieces.

### The planner loop

A wake of the planner sent by the watchdog only when `watchdog-report.json` has an item
marked for the planner. The planner handles the gaps marked as needing judgment and files
one automation task for each gap kind the watchdog does not yet know, which keeps
DEC-0401's filing rule. No clock wakes the planner. The delivery from the watchdog to the
planner confirms receipt; an unconfirmed delivery goes to the channel above the planner.
Decided in OQ-5.

### Scheduled restart (stopgap)

Evidence for: the stall of 12-03 ended when the dispatch session was restarted; a daily
restart would have bounded it at 24 hours, cleared the orphaned hook and replaced the
stale scheduler build. Evidence against an unqualified restart: five past incidents were
caused by restarts (AISDLC-1106, AISDLC-1150, AISDLC-1448, AISDLC-1258, AISDLC-1340, all
since guarded), and `down` followed by `up` kills running work and appears to requeue a
task that already has a verdict (inferred from `down.ts:171-173`).

The proposed form: `cli-hierarchy restart --all`, launched from the repository root by
the operating system's job scheduler, which keeps inflight claims, waits for busy
executors at a task boundary, and writes handoffs. Two gaps in that form need closing
first: it can fail when dispatch is busy, and it leaves the planner alone. It would not
have fixed the stuck claim (d) or the judgment signal (h). No decision on `main` rules
for or against a scheduled restart; it is OQ-2's concern as a repair that acts without a
person, and its cadence is OQ-4's.

## Design Details

### Schema Changes

- A hand-off table module in `pipeline-cli` (row id, marker reader, owner, limit,
  outcome, repair id).
- Board files: `watchdog-report.json` (latest), `watchdog.jsonl` (append-only),
  `worktree-sweep.jsonl` (from AISDLC-1519).
- Configuration for limits and the upper channel under `.ai-sdlc/`, shape decided with
  OQ-3 and OQ-4.

### Behavioral Changes

- The fallback tick fires on any pending hand-off, not only on a non-empty queue.
- `judgment`, executor cap, held-for-planner and scheduler stall become pushed reports.
- Escalations are re-raised until answered.
- `cli-hierarchy status --check` exits non-zero on any open gap.

### Migration Path

Phase 1 ships the table and the watchdog in report-only mode beside the existing
detectors. Existing detectors that the table makes redundant are deleted in a later
phase, each with the evidence that its row covers it.

## Backward Compatibility

Adopters without the watchdog job installed keep today's behaviour; `doctor` reports the
missing job. No existing board file changes shape.

## Alternatives Considered

### Alternative 1: Fix each defect and add no watchdog

The filed tasks close this week's defects. The pattern remains: the next defect in the
host or the tick again disables the checks that would report it.

### Alternative 2: Extend the reconcile scheduler

The scheduler already watches the host. It is itself unwatched, runs for days on the
build it started with, and discards its tick output. Extending it keeps a single watcher.
Kept as an option under OQ-1.

### Alternative 3: A model session as the watchdog

A recurring model loop can notice anything, but it spends the subscription budget, stops
at a usage limit (the cause of failure g) and depends on a session staying alive. The
proposal uses a model only for judgment, on the output of deterministic code.

### Alternative 4: Periodic restart only

Bounds some failures at the restart interval and fixes none; it does not touch a stuck
claim, a lost control line, a held PR or lost work, and restarts have caused incidents.
Proposed as a stopgap, not as the fallback.

## Implementation Plan

1. Hand-off table and checker, report-only; `status` reads the report.
2. Operating-system job, own log, mutual staleness check with the tick.
3. Fallback tick on any pending hand-off; pushed reports for the four pull-only signals.
4. Repair catalogue (per OQ-2); re-raised escalations; upper channel (per OQ-3).
5. Planner loop on the report (per OQ-5), with a watchdog-to-planner delivery that
   confirms receipt; a decision superseding DEC-0401 when this RFC is accepted.
6. Scheduled restart (AISDLC-1520 to AISDLC-1522); disk-growth limits; deletion of redundant
   detectors.
7. Operator runbook and `doctor` check.

Phase tasks are filed from AISDLC-1523 onward (2026-12-06), after the Open Questions were
resolved and this RFC was signed off.

## Assumptions

- The harness re-reads the plugin store from disk across processes (inferred from failure
  f; the test required by AISDLC-1517 settles it).
- The ticks between 20:03Z and 20:52Z on 2026-12-03 were the scheduler's fallback
  (inferred from their 2-minute rhythm; the record was overwritten).
- AISDLC-1406's worktree was removed by the tick sweep between 2026-11-30 and 2026-12-03
  (inferred; no removal log exists).

## Context

No knowledge entries matched (`cli-context query "workflow gap watchdog fallback tick
host liveness"`, `"plugin store shared key cross project hierarchy reenter queue"`,
`"worktree sweep removes failed task uncommitted work"`). Sources: the planner session
of 2026-12-06 and its five read-only investigations; decision records DEC-0392, DEC-0401,
DEC-0455, DEC-0211, DEC-0263; tasks AISDLC-1096, AISDLC-1272, AISDLC-1507, AISDLC-1514 to
AISDLC-1519.

## Open Questions

### OQ-1: Where the watchdog runs

Open: (a) a job of the operating system's scheduler (launchd on macOS, cron or a systemd
timer elsewhere), installed by `cli-hierarchy up` and checked by `doctor`; (b) inside the
reconcile scheduler, with a separate small job that only checks the scheduler is alive and
current; (c) a recurring loop in a model session. Also open: how adopters on other
platforms and in CI-only setups get it.

**Resolution (2026-12-06, full rubric, operator):** **(a) An operating-system job of its
own.** A launchd job on macOS, one per repository, built the way the webhook forwarder's
installer is, with the board directory as an absolute path; `cli-hierarchy up` installs
it, `cli-hierarchy down` removes it and `doctor` reports a missing job. It runs every 30
seconds, the host tick interval, so the 90-second limit of OQ-4 is seen within one run.
On a platform without launchd the command prints the line to schedule and exits 0, as
AISDLC-1522 does for the restart job. A setup with no hierarchy sessions (CI only) has
nothing to watch and gets nothing; an install path for systemd or cron is filed when an
adopter on such a platform asks. Rejected: (b) inside the reconcile scheduler with a
small liveness job (the checks would run in a process that nothing restarts, and it
needs an operating-system job too, so the platform gap is the same), and (c) a loop in a
model session (every run is a model turn on the subscription the executors share, and it
stops at a usage limit). A watchdog off the machine, such as a scheduled workflow, is
ruled out because the board directory is local to the checkout. **Counter-argument:**
launchd exists only on macOS, so an adopter on Linux gets a printed command and no
watchdog until they schedule it, while the reconcile scheduler runs wherever the
hierarchy runs. The pick survives because (b) needs an operating-system job as well, the
scheduler is started only by `up` and `restart`, nothing restarts it, and its fallback
tick output is discarded. **Check:** the assumption that a run every 30 seconds is cheap
enough to leave on; it is falsified when the watchdog log shows runs that take over 5
seconds, or a run still going when the next one starts. **Substantive gaps surfaced:** a
job that is never installed or is unloaded is silent, so the tick and `status` read the
watchdog's last run time and report a stale watchdog, and `doctor` reports a missing
job; the watchdog, its installer and the `doctor` check are implementation tasks of this
RFC. Per repository or per machine is OQ-6. **Evidence:** planner session ledger
`rfc0064-OQ-1/ledger.json` (checker passed; a session artifact, not committed).

### OQ-2: Which gaps the watchdog may repair without a person

Open: (a) report-only, every repair is a person's or the planner's; (b) a closed catalogue
of idempotent repairs that never discard work (fallback tick, requeue of a claim with no
executor, forwarder rebuild, retry of a lock-refused control line), everything else
reported; (c) the catalogue plus session restarts and the scheduled `restart --all`.
Also open: whether the repair catalogue and the mitigation catalogue of the Draft
flow-KPI RFC (PR #3299) are one list with one owner.

**Resolution (2026-12-06, full rubric, operator):** **Option (c): closed catalogue, restarts
on a bad liveness signal, and a daily `restart --all` as a stopgap.** The watchdog may
repair without a person from a closed catalogue of four actions: run a fallback tick,
requeue a claim whose executor is gone, rebuild the webhook forwarder, and retry a control
line refused by the reconcile lock. An entry must be idempotent, stop no running work and
discard no unrecorded state; adding an entry needs a decision record. It may also restart a
component whose liveness row is bad (stale, dead, old build, failing). Until those
liveness restarts have shipped, a daily `cli-hierarchy restart --all` runs from the
operating system's job scheduler; a decision removes it afterwards. Only `restart --all` is
used, never `down`, so DEC-0455 and the operator direction of 2026-10-28 (a full teardown
is an operator action) are untouched. **Counter-argument:** a clock-driven restart acts
with no evidence of a fault, the pattern DEC-0392 removed for claims, and restarts on
evidence alone would give the same recovery. The pick survives because evidence needs the
watchdog, which has no code yet, while the restart command exists today, keeps inflight
claims and refuses a busy dispatch session. **Check:** the assumption that
`restart --all`, run with nobody watching, stops no running task and loses no unrecorded
state; it is falsified by the first scheduled restart that does either. Known limits: a
claim taken during the restart returns to the queue; the webhook receiver is restarted
only when a secret is set; none of the five past restart incidents involved
`restart --all`, so it has no unattended history. **Substantive gaps surfaced:** three
tasks must land before the restart is scheduled: `restart --all` exits 1 when dispatch is
busy; it leaves the planner alone; and the job that runs it, which must push a report when
a run fails. **Evidence:** planner session ledger `rfc0064-OQ-2/ledger.json` (40 entries, checker
passed; a session artifact, not committed). The restart's hour and frequency are resolved
under OQ-4.

**Resolution of the two catalogues (2026-12-06, full rubric, operator):** **(a) Two lists,
two owners.** The repair catalogue stays the watchdog's: closed, run by code with no model,
and an entry is added only by a decision record. The mitigation list stays with the Draft
flow-KPI RFC (RFC-0063, PR #3299) and is decided in that RFC's own walkthrough. One rule
ties them: the watchdog's requeue repair does not run while the board is held, whoever set
the hold (`cli-hierarchy hold`, the canary or the budget pacer). The fallback tick still
runs, because a held tick already skips claims, relaunches, re-queues, stall reaping and
session restarts by itself and keeps ingesting and reporting. The forwarder rebuild, the
control-line retry and the liveness restarts of components also keep running, and the
watchdog still detects and reports. Rejected: (b) one list in code owned by this RFC (it
would decide part of RFC-0063, whose OQ-1 on which mitigations dispatch may take alone is
open), and (c) one list owned by the dispatch model (repairs would depend on a session and
the subscription quota, which this RFC's definition of the watchdog and its Alternative 3
rule out). No catalogue at all is ruled out by the resolution above. **Counter-argument:**
two lists drift with no single owner to compare them: RFC-0063 lists "slow or pause new
claims" as a mitigation, while this watchdog runs a fallback tick and requeues a claim. The
pick survives because the two lists share no action today (the repairs act on components
and hand-offs, the mitigations on the order and pace of PR work), their runners differ on
purpose, and the hold rule keeps the watchdog from working against a pause set as a board
hold. **Check:** the assumption that the two lists stay separate in what they act on; it is
falsified when a resolution of RFC-0063, or a later decision, adds an action that is
already a repair or that undoes one. **Substantive gaps surfaced:** RFC-0063 never ties its
pause to the board hold, so the rule covers that pause only if RFC-0063 builds it as the
board hold. Note for the RFC-0063 walkthrough: check each mitigation against the repair
catalogue, and whether its pause is built as the board hold. The repair catalogue and its
check of the hold are implementation tasks of this RFC. **Evidence:** planner session
ledger `rfc0064-OQ-2b/ledger.json` (checker passed; a session artifact, not committed).

### OQ-3: The channel above the planner

Open: (a) a desktop notification on the operator's machine; (b) a message to a chat or
mail destination the operator configures; (c) a GitHub issue or a comment on a standing
issue; (d) a combination by severity. Also open: what is sent there (only gaps the
planner cannot receive or holds itself, or every escalation past its limit), and how an
adopter with several operators routes it.

**Resolution (2026-12-06, full rubric, operator):** **A desktop notification always, plus
a chat webhook when one is configured.** Both paths carry the same message, with no
severity levels; nothing is posted to GitHub. The webhook URL is a secret read from the
environment, not from a committed file. What is sent: only an escalation where the
planner is the holder, is not running, or has not acted within the row's limit, repeated
every 60 minutes while it stays open; not every report. Several operators share one
destination per repository; routing per person is not built. Rejected: (a) a desktop
notification only (it reaches only a person at the machine), a webhook only (no channel
at all until one is configured), and (c) a GitHub issue or comment (it spends the GitHub
REST quota, which ran out on 2026-11-27, DEC-0445). Letting the dispatch session's model
decide what reaches the operator is ruled out because the channel must not depend on a
hierarchy session or on the subscription quota. **Counter-argument:** a second path is
more to configure and keep secret for a channel that should almost never fire, and the
desktop notification alone works with no setup. The pick survives because the cases this
channel exists for are the ones where nobody is at the machine, and with no webhook set
it is the desktop notification alone, so it costs nothing until one is configured.
**Check:** the assumption that a desktop notification alone does not reach the operator
soon enough when away from the machine; it is falsified if the operator reports seeing
those notifications within the hour. **Substantive gaps surfaced:** a failed webhook post
(bad URL, no network) would be silent, so the watchdog logs each send result in
`watchdog.jsonl`, the desktop notification still fires, and `status` shows the last
failed send; the sender and the destination setting are implementation tasks of this
RFC, and the security reviewer reads the task that adds the webhook secret.
**Evidence:** planner session ledger `rfc0064-OQ-3/ledger.json` (checker passed; a session
artifact, not committed).

### OQ-4: Time limits per hand-off

Each row needs a limit after which it is a gap, and a repeat interval for its report.
Open: (a) one default for all rows; (b) a limit per row with shipped defaults and
per-repository overrides; (c) limits derived from observed durations. Also open: the
hour and frequency of the scheduled restart if OQ-2 allows it, and whether a held PR that
is expected to wait (an RFC draft with no task id) can be marked as such with an expiry.

**Resolution of the restart schedule (2026-12-06, full rubric, operator):** **Once a day
at 05:00 local time (MST) in this repository.** This is this repository's value; no
default ships (AISDLC-1522). Of 128 tasks finished in the 14 days to 2026-12-06, none
finished between 04:00 and 06:59 local, so the run should meet no running work. A stall is
bounded at 24 hours. **Counter-argument:** the machine may be asleep at 05:00 and a failure
then is read late, where 08:00 is watched. The pick survives because launchd starts a
calendar job missed during sleep when the machine wakes, a failed run is pushed to the
planner and written as an escalation file (AISDLC-1522), and a run whose wait times out
stops nothing. **Check:** the assumption that 04:00 to 07:00 local stays quiet; it is
falsified when the run log shows busy executors waited for, or a wait that timed out, on
three or more days in a week. **Substantive gaps surfaced:** the value is written to the
configuration only after AISDLC-1522 lands, which depends on AISDLC-1520 and AISDLC-1521.
**Evidence:** planner session ledger `rfc0064-OQ-4a/ledger.json` (checker passed; a
session artifact, not committed).

**Resolution of the row limits (2026-12-06, full rubric, operator):** **A limit per row,
set by a rule and not by new numbers.** A row that already has a limit keeps that value
and the place it is read from today: drain stall 30 minutes and a PR held for the planner
60 minutes (`stallAfterMinutes`, `stuckAfterMinutes`, read from the board's `config.json` when set;
neither is set in this repository, so the code defaults apply), PR
aging 6 hours and host tick 90 seconds (code constants with no override), worktree removal
6 hours (a code default that a `hierarchy.worktrees` block in `.ai-sdlc/pr-lifecycle.yaml`
can override). A row owned by a machine with no limit today (brief to queue, a claim that
already has a verdict, verdict to dispatch, control line) gets three missed ticks, 90
seconds, the rule the scheduler already uses for the host. A row that waits on a person
(escalation to answer, failed verdict escalated) gets 60 minutes. Every report repeats
every 60 minutes while the gap stays open. Overrides for the rows with no limit today go
in a new block of the committed `.ai-sdlc/pr-lifecycle.yaml`. Rejected: one 60-minute
limit for all rows (40 times slower than the host limit, 6 times faster than the worktree
limit), limits derived from recorded durations (four transitions record no end time
today, and a slow week raises its own limits), and no limit (rows pending in normal work
are reported on every run). **Counter-argument:** it keeps numbers nobody chose for this
purpose; 60 minutes was set for a stuck PR, not for an unanswered escalation. The pick
survives because DEC-0392 removed a limit that restarted work from zero, while these
limits only report or trigger a repair from the closed list of OQ-2, and every value has
a named source. **Check:** the assumption that three missed ticks is long enough that a
busy machine raises no false gaps on the machine-owned rows; it is falsified when the
watchdog log shows more than five gaps in a week that closed by themselves before the
next run, with no repair. **Substantive gaps surfaced:** the watchdog, its table and the
limits block are not built; they are implementation tasks of this RFC. The watchdog
report lists each row's limit in force so an override set too high is visible.
**Evidence:** planner session ledger `rfc0064-OQ-4b/ledger.json` (checker passed; a
session artifact, not committed).

**Resolution of the held-PR mark (2026-12-06, full rubric, operator):** **(a) The existing
per-PR hold gains an expiry.** A PR expected to wait is marked with
`cli-hierarchy pr-hold <pr> --reason <text> --until <date>`. The hold turns a PR routed to
the planner into a held PR (the reconciler's `held` action, an armed PR disarmed first),
which stops the hourly repeat. The watchdog does not report a held PR until its date
passes; a hold with no date counts as expired, so a hold set without a date, silent today,
is reported. After the date, the PR is reported every 60 minutes like any other gap until
the hold is cleared or given a new date. The date does not lift the label: a held PR that
becomes ready stays unmerged until someone runs `pr-hold --clear`. Rejected: (b) a second,
non-blocking mark on the landing record (two ways to excuse a PR, with their own command
and field), (c) no mark (a PR meant to wait is reported every 60 minutes; #3299 has been
re-notified 50 times since 2026-12-04), and (d) the hold as it is with no expiry (a
forgotten hold stays silent until its PR is merged or closed). A separate lane for RFC
draft PRs is ruled out because such a PR would land without the planner's go.
**Counter-argument:** the label does more than excuse: it blocks arming and merging and
turns GitHub auto-merge off, so a wait that ends early costs a manual clear, which (b)
avoids. The pick survives because it is one mechanism and not two, the date bounds a
forgotten hold, and the only PR routed to the planner today, #3299, is refused by the merge
gate's task-id trust check with or without a hold. A planner ruling does not fit #3299: a
ruling does not convert a trust-refusal route, its `until` is a task id and not a date, and
no board manifest exists for the PR to carry one. **Check:** the assumption that a PR
expected to wait is also one that should not merge meanwhile; it is falsified when, twice
in 30 days, a PR held with a date was ready to merge and waited on the label.
**Substantive gaps surfaced:** the `--until` flag, where its date is stored (no expiry,
acknowledgement or snooze field exists on a hold or a landing record) and the watchdog
reading it are implementation tasks of this RFC. A date set far in the future hides a PR,
so the watchdog report lists every held PR with its date; the report at expiry goes to the
planner and, unanswered within the row's limit, to the channel above it (OQ-3).
**Evidence:** planner session ledger `rfc0064-OQ-4c/ledger.json` (checker passed; a session
artifact, not committed).

### OQ-5: The planner loop and DEC-0401

DEC-0401 keeps a 30-minute planner wake until consecutive wakes find nothing to do. The
wake job was deleted on 2026-11-11 on the operator's instruction; DEC-0401 is answered, so
its timebox has no effect; the planner launch list disallows the Cron tools but not
ScheduleWakeup. Open: (a) the wake becomes this RFC's planner loop, driven by
the watchdog report and woken only when the report has an item for the planner; (b) the
wake stays on a fixed cadence beside the watchdog until the watchdog has run clean for a
set period; (c) the wake is retired when the watchdog ships. Also open: who starts the
loop, since a session-scheduled job dies with its session.

**Resolution (2026-12-06, full rubric, operator):** **(a) The wake becomes this RFC's
planner loop, driven by the report.** The watchdog, an operating-system job with no model,
sends the planner a prompt when its report has an item marked for the planner; the
watchdog, not the planner session, starts each wake. The planner handles the item and files
one automation task for each gap kind the watchdog does not know, which keeps DEC-0401's
filing rule. No wake runs on a clock before the watchdog ships. DEC-0401 is superseded by
a new decision when this RFC is accepted. Rejected: (b) an hourly `/loop` now beside the
watchdog until 14 days pass with no gap found by hand (every wake is a model turn on the
quota the executors share, and a wake started inside the session is the kind that was
lost before), and (c) retiring the wake now with no filing rule. **Counter-argument:** the
free wake worked: eight completed tasks cite the 2026-11-08 ruling (AISDLC-1242 to 1244 by
its date, AISDLC-1247 to 1251 by DEC-0401), and the 2026-12-03 stall began after the wake
was deleted, while `status`, which the wake read in its first step, showed the heartbeat
`failing`. The pick survives because a wake inside the planner is a single point of
failure that shares the subscription quota with the executors, the daily restart chosen
in OQ-2 and OQ-4 bounds a stall at 24 hours once AISDLC-1522 lands, and the filing rule
turns an unlisted gap found by hand into a row. **Check:** the assumption that a loop
driven by the report catches what the free wake caught; it is falsified when, after the
watchdog ships, a gap that no row covers is found by hand twice in 30 days.
**Substantive gaps surfaced:** `cli-hierarchy send` delivers nothing by design and the
socket notifier can report success when nothing arrived (AISDLC-1464), so a
watchdog-to-planner delivery that confirms receipt is an implementation task of this RFC;
an unconfirmed delivery goes to the channel above the planner (OQ-3). Until the watchdog
ships, no clock wakes the planner. **Evidence:** planner session ledger
`rfc0064-OQ-5/ledger.json` (checker passed; a session artifact, not committed).

### OQ-6: One watchdog per repository or per machine

Several projects run hierarchies on one machine and share its load, its plugin store and
its subscription quota (failures f and j crossed project lines). Open: (a) one watchdog
per repository, each blind to the others; (b) one per machine that reads every board it
is told about and can see cross-project causes (load, shared store, quota); (c) one per
repository plus a small machine-level check for the shared resources.

**Resolution (2026-12-06, full rubric, operator):** **(a) One watchdog per repository.**
Each reads only its own board, plus the machine's load and the account's usage, as the
executor cap and the budget pacer of each board do today; this confirms the
per-repository job of OQ-1. No machine-level list of boards is added. Rejected: (b) one
per machine (it needs a machine-level list of boards, which does not exist, and a rule
for which repository's build runs, and one failed job stops detection for every
project), and (c) one per repository plus a machine-level check (two things to install
and watch, and it still needs the list of boards to name a project). One watchdog for
the account across machines is ruled out because multi-machine scheduling is a non-goal
(RFC-0060). **Counter-argument:** a failure that crosses projects is what a
per-repository watchdog cannot explain: failure f ran one project's control lines on
another project's host, and failure j was a cap of 0 from load headroom, which another
project on the same machine may cause (an inference; no record says one did). The pick
survives because failure f is to be deleted at its source by AISDLC-1517, failure j will
be reported by each board's own liveness row whatever its cause, and the forwarder's
machine-wide launchd label was replaced by per-project labels to stop collisions
(AISDLC-1256). **Check:** the assumption that a cause in another project is rare enough
to find by hand; it is falsified when, twice in 30 days, a report from one board could
only be explained by reading another project's board. **Substantive gaps surfaced:** two
boards can each report cap 0 with nobody connecting them, so the report carries the
limiting input the cap line of `status` already names ("limited by load headroom"),
together with the load and usage state; the report format is not specified yet and is an
implementation task of this RFC. **Evidence:** planner session ledger
`rfc0064-OQ-6/ledger.json` (checker passed; a session artifact, not committed).

## Sign-Off

| Role | Owner | Status | Date |
|---|---|---|---|
| Engineering | Dominique Legault | ✅ Signed (six OQs resolved through the full rubric; the watchdog is deterministic code started by the operating system, outside every component it watches) | 2026-12-06 |
| Operator | Dominique Legault | ✅ Signed (every resolution answered by the operator and recorded under its question with its Check; repairs are a closed catalogue and a full teardown stays an operator action) | 2026-12-06 |
| Product | | pending | |
| Design | | pending | |

## Revision History

- 2026-12-06: Draft v0.1 from the operator's direction and five read-only investigations.
- 2026-12-06: v0.2, Signed Off (Engineering + Operator). All six Open Questions resolved by
  operator walkthrough through the decision rubric; each resolution is under its question.
  - OQ-1: own launchd job per repository, every 30 seconds.
  - OQ-2: closed catalogue of four repairs, restarts on a bad liveness signal, daily
    `restart --all` as a stopgap; two catalogues with two owners, and the requeue repair
    pauses under a board hold.
  - OQ-3: desktop notification always, chat webhook when configured, nothing to GitHub.
  - OQ-4: restart once a day at 05:00 local in this repository; a limit per row set by rule;
    `pr-hold --until` marks a PR expected to wait.
  - OQ-5: the planner loop is driven by the watchdog report; DEC-0401 is superseded on
    acceptance.
  - OQ-6: one watchdog per repository.
  - Wording aligned with the resolutions: the Outcomes repair list, `stall-notice`, and the
    limit keys.

## References

- `docs/operations/cli-hierarchy.md`
- `pipeline-cli/src/hierarchy/host-liveness.ts`, `pipeline-cli/src/steps/00-worktree-disposition.ts`, `ai-sdlc-plugin/hooks/hierarchy/dispatch.ts`
- RFC-0051, RFC-0054, RFC-0058, RFC-0059
