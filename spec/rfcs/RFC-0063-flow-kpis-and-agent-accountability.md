---
id: RFC-0063
title: Flow KPIs with accountable owners instead of hard workflow limits
status: Implemented
lifecycle: Implemented
author: 'Dominique Legault'
created: 2026-12-04
updated: 2026-12-29
targetSpecVersion: v1alpha1
requires: []
assumes: [RFC-0033, RFC-0049, RFC-0050, RFC-0051, RFC-0054, RFC-0058]
runtimeEvidence: []
requiresDocs:
  - concept
---

# RFC-0063: Flow KPIs with accountable owners instead of hard workflow limits

**Status:** Implemented (2026-12-29; signed off v0.2, 2026-12-07): all six Open Questions resolved by operator walkthrough through the decision rubric; each resolution is under its question.
**Lifecycle:** Implemented; signed off (Engineering + Operator, 2026-12-07; Product and Design pending)
**Author:** Dominique Legault
**Created:** 2026-12-04
**Updated:** 2026-12-29
**Target Spec Version:** v1alpha1

> Draft from the operator's direction of 2026-12-04, given in the planner session after
> DEC-0467 deleted the open-PR limit: "Instead of setting hard limits we instead need to
> have observability in place along with KPIs that measure performance that the agents are
> held accountable for, so if the KPI ... increases the responsible agent operator dispatch
> is held accountable for why that KPI is increasing and takes steps to mitigate it and
> decrease time it takes for a PR to land." The facts below come from a read-only survey of
> `main` at 94295e771 on 2026-12-04. The operator resolved all six Open Questions on
> 2026-12-07 with the full decision rubric (evidence ledgers checked against each question
> as asked); each resolution is under its OQ. DEC-0469 records the operator-dispatch model
> reversal.

## Summary

The framework handles flow problems with hard limits: the open-PR limit (DEC-0373), its
ceiling (DEC-0396) and park (AISDLC-1480). In the arcana-website adopter they stopped PRs
shipping for days, worst with several people on one repository, and DEC-0467 deleted them.
A limit hides a problem behind a stall; nobody is asked why the queue grew.

This RFC replaces limits with four things: (1) a small set of flow KPIs computed from
GitHub, the one source every person and checkout shares; (2) a target per KPI, stored in
committed config; (3) an owner per KPI, a role that must answer for a breach; (4) a breach
episode record: when a KPI crosses its target the owner records a cause and the mitigation
it takes, and the episode closes only when the KPI recovers. The headline KPI is time to
land. The owner of the flow KPIs is operator-dispatch, which gets its model back for this
work (operator direction 2026-12-04; see OQ-1), while tick, sweep and reconcile stay code.

## Motivation

- **Limits stall instead of explaining.** DEC-0396 records that the ceiling "turned a bug
  into a stall" twice on 2026-11-07. In arcana, PR #518 sat parked, CLEAN and approved, two
  days after the PR it made room for merged; 5 of 753 landing records were parked and none
  was ever unparked (PR hold audit, 2026-12-04).
- **The data exists but nobody owns it.** `pipeline-cli/src/kpi/pr-throughput.ts`
  (AISDLC-877) already reports opened vs landed per day and open-to-land latency (median,
  p90, max), with a "backlog growing" signal (landed/opened below 1.0 two days running).
  `docs/operations/kpi.md` says it is a manual run, "not wired into" any monitor. No target,
  no owner, no breach record.
- **Local state misleads several people.** Landing records, board verdicts, `hold-events.jsonl`
  and drain-stall records live under `.ai-sdlc/dispatch/`, gitignored (`.gitignore:142`).
  Each person's checkout sees a different board. A KPI that holds an agent to account must
  read the same numbers for everyone.
- **The breach-routing pattern already exists.** Drain-stall (threshold in config, one record
  per episode, one planner notice) and webhook-health (one operational decision per episode,
  scope `webhook-health:<since>`, closed on recovery) are the shape a KPI breach needs.

## Goals

1. Time to land, open unmerged task PRs and their age, landing ratio, rework rounds and
   closed-unmerged are computed on a schedule, from GitHub, identically for every checkout.
2. Each KPI has a committed target and a named owner role.
3. A breach opens exactly one episode, notifies the owner once, and stays open until the KPI
   is back within target; the episode records cause, mitigation actions and recovery time.
4. The operator sees KPIs, open episodes and owner performance (time to acknowledge, time to
   recover) in `cli-hierarchy status` and the operator digest without running anything.
5. No KPI blocks work by itself. A breach never refuses a claim, a merge or a push unless the
   owner chooses that as a mitigation under OQ-3.

## Non-Goals

- Reintroducing a hard limit under another name.
- A dashboard product; RFC-0033 stays the periodic report layer. This RFC feeds it.
- Cost KPIs (RFC-0004, RFC-0050 scorecards) and review-quality KPIs (RFC-0055); they can be
  added to the same registry later.
- Automating responses to dependency limits (GitHub quota, runners); those stay
  operator-only (DEC-0433).

## Proposal

### KPI set (v1)

| KPI | Definition | Source | Direction | Default owner |
|---|---|---|---|---|
| `time-to-land` | Task PR opened to merged, p50 and p90 over a rolling 7 days | GitHub PR `createdAt`/`mergedAt` | lower is better | operator-dispatch |
| `open-task-prs` | Open unmerged task PRs now, and the age of the oldest | GitHub open PR list | lower is better | operator-dispatch |
| `landing-ratio` | Landed / opened per day, 3-day rolling | `kpi/pr-throughput.ts` | at least 1.0 | operator-dispatch |
| `rework-rounds` | Rebase, repair and re-entry rounds per landed PR, p90 | GitHub timeline (force-pushes) plus landing history where present | lower is better | operator-dispatch |
| `time-blocked` | Time a PR spends DIRTY, BEHIND, waiting on CI or waiting on review, per state | GitHub timeline and check runs | lower is better | operator-dispatch |
| `closed-unmerged` | PRs closed without merge in the window | `kpi/closed-unmerged.ts` | target 0 | planner |

GitHub is the source for every number, so two people's checkouts compute the same value.
Local landing history only adds detail (e.g. which repair step ran) and never changes a KPI.

### Targets

A committed `.ai-sdlc/kpi.yaml` holds per-KPI `target`, `window`, `owner` and `breachAfter`
(how long the KPI must stay over target before an episode opens, so one slow PR does not
page anyone). How defaults are set is OQ-2.

### Breach episodes and accountability

1. The scheduler (the deterministic tick that today runs reconcile) evaluates KPIs every
   tick, from a cached GitHub snapshot refreshed at most every N minutes (gh call volume is
   reported, not throttled; see Backward Compatibility).
2. Over target for `breachAfter` → open one episode: `cli-decisions escalate --route
   operational --scope kpi:<name>:<since>` with the KPI series, the target and the PRs that
   drive it (e.g. the five oldest open PRs and the state each is stuck in).
3. The owner must record, within an acknowledgement window, a **cause** (one of a fixed
   list: CI red or slow, review backlog, rebase churn, executor capacity, external
   dependency, task too large, other with text) and the **mitigations** it took or queued.
4. The episode closes automatically when the KPI is within target for one window, with the
   recovery time recorded. An episode with no acknowledgement in its window, or that
   reopens three times in 7 days, escalates to the operator.
5. The operator digest lists open and closed episodes since the last digest with cause,
   actions and recovery time; `cli-hierarchy status` prints one `KPI` line per breached KPI.

### Owner performance

Per owner role: episodes opened, median time to acknowledge, median time to recover,
reopen count. These are the numbers the operator holds the owner to.

### Mitigation catalogue

Mechanical actions the owner can take without a design decision, all of which already exist
or are small:
- land and repair before claiming (the existing tick ordering, kept by AISDLC-1502);
- move the oldest stuck PRs to the front of the repair queue;
- re-run a flaky required check once (not a dependency-limit workaround);
- route a review-backlog breach to the planner to split or re-prioritise tasks;
- slow or pause new claims while the breach lasts (only if OQ-3 allows it).

## Design Details

- **Snapshot store:** OQ-4. The candidate shapes are a committed file updated by a
  decisions-sync style PR, a GitHub artefact (check run or pinned issue), or per-checkout
  cache computed from GitHub (same numbers everywhere, nothing committed).
- **Episode store:** the decision catalog (committed, shared). No new store.
- **Reuse:** `createPlannerNotifier` (`hierarchy/planner-notify.ts`) for notices; the
  webhook-health episode code for open/close; `kpi/pr-throughput.ts` for the throughput and
  latency maths.
- **Relation to RFC-0057 and RFC-0058:** KPI evaluation is deterministic and runs in the hooks-module tick. Diagnosis and the episode record are model turns in the operator-dispatch session, reversing the model-less host; RFC-0057 (reserved) is re-scoped from "retire the role" to "keep the deterministic loop as code under a role that also has a model".

## Backward Compatibility

Additive. `cli-kpi pr-throughput` keeps working. Adopters without `.ai-sdlc/kpi.yaml` get the
defaults chosen under OQ-2. The extra GitHub reads per snapshot are reported in the
`gh calls last hour` status line; if they hit a quota, that is escalated under DEC-0433, not
throttled in code.

## Alternatives Considered

- **Keep hard limits and tune them.** Rejected by DEC-0467.
- **Report-only KPIs with no owner.** That is today's `cli-kpi`; nobody runs it, nothing
  changes.
- **Make every agent accountable for every KPI.** Diffuses responsibility; one owner per KPI.

## Implementation Plan

1. **Measure:** KPI registry and GitHub snapshot; `cli-kpi status` and the `status` line; no
   targets yet. Gives a baseline.
2. **Target and episode:** `.ai-sdlc/kpi.yaml`, breach detection, episode open/close through
   the decision catalog, planner/owner notice.
3. **Accountability:** acknowledgement window, cause list, mitigation record, owner
   performance in the digest.
4. **Mitigations:** the catalogue actions the OQ-3 answer allows.

AISDLC-1502 (the removal of the open-PR limit) has landed, so phase 1 is what makes the
open-PR backlog visible again.

## Open Questions

### OQ-1: When operator-dispatch's model is woken, and what it may do on its own

Operator direction (2026-12-04, planner session): operator-dispatch is the accountable owner
of the flow KPIs and has a model. "I never designed operator dispatch to have no model ...
the framework decided that everything it was doing was deterministic and decided to turn off
the model ... that's not the case yet because the work it needs to do isn't complete."
This reverses the model-less host (AISDLC-1035, #1957), RFC-0058 OQ-6 ("model-less dispatch
session hosts the RFC-0057 scheduler") and the premise of RFC-0056 OQ-5 / reserved RFC-0057;
DEC-0469 records the reversal. The tick, sweep
and reconcile stay deterministic code in the hooks module; the model is added for the work
code cannot do: diagnosing a breach, choosing mitigations, writing the episode record.
Open: (a) the model is woken only by a breach episode (and a reopened one); (b) also on a
fixed cadence for a short KPI review even with no breach; (c) also for every PR the
reconciler would today route to the planner, so dispatch absorbs flow problems before the
planner sees them. Also open under this OQ: which mitigations dispatch may take without the
planner (the catalogue below, OQ-3) and the model it runs (today's frontmatter pins
`model: sonnet`).

**Resolution (2026-12-07, full rubric, operator):** **(a) A breach episode wakes the
model.** The dispatch model is woken only when a breach episode opens or reopens, and once
more if the episode is still unacknowledged when its acknowledgement window ends. Code opens
the episode and attaches the numbers and the PRs driving them; the model writes the cause
and the mitigations. Without the planner, dispatch may only move the oldest stuck PRs to the
front of the repair queue and re-run a failed required check once; splitting or
re-prioritising tasks goes to the planner, and a pause follows OQ-3. The model stays
`sonnet`. An unacknowledged episode reaches the operator through the RFC-0064 channel
(AISDLC-1528), not through the model. Rejected: (b) a fixed-cadence review with no breach,
(c) dispatch handling every PR now routed to the planner, (d) no model (the causes "task
too large" and "other" need judgment). **Counter-argument:** (c) would cut time to land
most, because routed PRs are where PRs wait longest. The pick survives because there is no
data yet on how well dispatch diagnoses; the owner-performance numbers of phase 3 decide
whether to add (c) later. **Check:** breaches are rare enough that a model turn per episode
costs little and frequent enough to catch slow flow early; falsified if phase 1 shows time
to land worsening for days without an episode, or episodes opening many times a day.
**Substantive gaps surfaced:** nothing lets the hooks module prompt the dispatch model (the
module has no `prompt.submit` port), and `commands/operator-dispatch.md` still says
"model-less host"; both are implementation tasks. **Evidence:** planner session ledger `rfc0063/OQ-1/ledger.json` (checker passed against the asked draft; a session artifact, not committed).

### OQ-2: How targets are set

(a) Fixed defaults in code (e.g. time-to-land p90 under 24 h, landing ratio at least 1.0);
(b) derived from the repository's own baseline (e.g. the last 30 days' p90) and tightened
over time; (c) no default: an adopter must set targets before episodes open.

**Resolution (2026-12-07, full rubric, operator):** **Seeded once from the
repository's own history (new option d).** When phase 2 is switched on, a command writes the
last 30 days into `.ai-sdlc/kpi.yaml` as fixed numbers: time-to-land p90 at twice the
measured p90, `open-task-prs` and oldest age at twice their measured peaks; landing ratio is
fixed at 1.0 and closed-unmerged at 0. With fewer than 20 landed task PRs in the 30 days it
writes fixed defaults (time-to-land p90 under 24 h, landing ratio at least 1.0). Nothing
re-derives a target afterwards; changing one is a committed edit by the planner. Rejected:
(a) one fixed default everywhere (here 24 h never fires against a measured p90 of 2.8 h;
somewhere slower it fires daily and is ignored), (b) automatic re-derivation (the target
drifts up as flow worsens), (c) no default (no episode ever opens). **Counter-argument:**
seeding accepts today's speed as good enough when the aim is for time to land to go down.
The pick survives because the seed only decides when an episode opens; tightening is a
one-line committed change made from episode data. **Check:** twice the 30-day figure
separates a real problem from normal variation; falsified if phase 1 shows ordinary weeks
crossing it or a bad week staying under it. **Substantive gaps surfaced:** nothing records
`open-task-prs` or oldest age over time, so phase 1 must, before the seed command can run.
**Evidence:** planner session ledger `rfc0063/OQ-2/ledger.json` (checker passed against the asked draft; a session artifact, not committed).

### OQ-3: May a breach slow or pause new claims

A pause on breach is a soft limit. Options: (a) never; mitigations only accelerate landing;
(b) the owner may choose a pause as a recorded mitigation, never automatic; (c) automatic
pause while `open-task-prs` or `time-to-land` is breached.

**Resolution (2026-12-07, full rubric, operator):** **Dispatch never pauses; the
planner may (a refinement of b).** When dispatch judges a pause would help, it asks the
planner in the episode record, and the planner may set the existing board hold
(`cli-hierarchy hold`) with the episode id in the reason. The episode's closing notice tells
the planner the hold is still set. A pause is never chosen when the recorded cause is an
external dependency (DEC-0433). The hold's role guard is unchanged. Rejected: dispatch
setting the hold itself with code lifting it on close (the canary and pacer pattern), never
pausing, and an automatic pause while a KPI is breached (the deleted limit again, DEC-0467).
**Counter-argument:** a dispatch-set hold that code lifts is faster and cannot be
forgotten. The pick survives because the board hold also stops relaunches and re-queues, so
it can lengthen time to land for the PRs already open; that trade-off is a judgment the
planner already owns, and this answer changes no control. Any pause is the board hold, as
RFC-0064 asks. **Check:** the planner answers a pause request quickly enough to matter;
falsified if episodes close or escalate before the planner acts on the request.
**Evidence:** planner session ledger `rfc0063/OQ-3/ledger.json` (checker passed against the asked draft; a session artifact, not committed).

### OQ-4: Where KPI snapshots live for several people on one repository

(a) Each checkout computes from GitHub, nothing shared but the numbers agree; (b) a
committed snapshot file updated by a bot PR; (c) a GitHub surface (pinned issue or check run)
that every checkout reads.

**Resolution (2026-12-07, full rubric, operator):** **(a) Each checkout computes from
GitHub; episodes are shared decision records.** Nothing else is stored shared; the numbers
agree because the source is the same. An episode is a decision record with scope
`kpi:<name>`, one open record per KPI. Before opening one, a checkout fetches and looks for
an open record with that scope on `origin/main` and on the `ai-sdlc/decisions-sync` branch,
and reuses it. When a fetch shows two open episodes for one KPI, the newer is closed as a
duplicate of the older. Rejected: (b) a committed snapshot updated by a bot PR (a PR every
few minutes), (c) a GitHub surface such as a pinned issue or check run (a write outside the
repository on every refresh), (d) one designated checkout (measurement stops when that
machine is off). **Counter-argument:** reads multiply by the number of checkouts, and two
checkouts can still open two episodes between fetch and push. The pick survives because
reads are counted in the `gh calls last hour` line and a quota hit goes to the operator
under DEC-0433, and the duplicate rule closes the race. **Check:** every v1 KPI can be
computed from GitHub alone; falsified if `rework-rounds` or `time-blocked` cannot be read
from the PR timeline, in which case that KPI is reported per checkout and marked so.
**Substantive gaps surfaced:** the duplicate-close rule and a read of landed PRs on the
tick (today only `cli-kpi` reads them) are implementation tasks. **Evidence:** planner session ledger `rfc0063/OQ-4/ledger.json` (checker passed against the asked draft; a session artifact, not committed).

### OQ-5: The operator-facing surface

(a) `status` line plus operator digest only; (b) also a GitHub issue per episode;
(c) also the RFC-0033 periodic report.

**Resolution (2026-12-07, full rubric, operator):** **(a) `status` and the operator
digest.** One `KPI` line per breached KPI in `cli-hierarchy status`, and a new "KPI
episodes" section in the operator digest listing open and closed episodes with cause,
mitigations, time to acknowledge and time to recover, plus the per-owner totals. An episode
that escalates to the operator uses the RFC-0064 notification (AISDLC-1528). Rejected: (b)
a GitHub issue per episode (a stream of outward posts, and RFC-0064 ruled against posting to
GitHub), (c) the RFC-0033 report (Draft, nothing built), status only (hides owner
performance). **Counter-argument:** an issue gives several people a shared thread to link
and comment on. The pick survives because the episode is already a committed, shared
decision record. **Check:** the operator reads the digest often enough for it to carry
accountability; falsified if `digest-status` shows delivered entries unreviewed for days.
**Substantive gaps surfaced:** the digest has no section where an open episode appears; it
is an implementation task. **Evidence:** planner session ledger `rfc0063/OQ-5/ledger.json` (checker passed against the asked draft; a session artifact, not committed).

### OQ-6: Which direction of "throughput" is the breach

The operator's direction said "if the KPI PR throughput increases". Throughput (PRs landed
per day) rising is good; the draft assumes the intended signal is the open-PR backlog or
time to land rising, or landing ratio falling below 1.0. Confirm.

**Resolution (2026-12-07, full rubric, operator):** **The aim is time to land; the
literal "throughput increases" is not the breach.** A breach is time to land rising past
its target, `open-task-prs` or the age of the oldest open task PR rising past target, or
the landing ratio falling below 1.0. PRs landed per day is reported and never breaches.
Rejected: the literal reading (landings per day rising), any KPI leaving a band in either
direction, and time to land alone. **Counter-argument:** time to land alone is simpler, one
number and one owner question. The pick survives because the time-to-land figure counts
only merged PRs, so a PR that never merges never enters it, and time to land alone would
stay quiet during exactly the stall behind DEC-0467. **Check:** "throughput" was shorthand
for PRs piling up or landing slowly; falsified if the operator meant landings per day.
**Substantive gaps surfaced:** the "two consecutive days below 1.0" rule in
`docs/operations/kpi.md` is prose only; the breach detector implements the ratio rule.
**Evidence:** planner session ledger `rfc0063/OQ-6/ledger.json` (checker passed against the asked draft; a session artifact, not committed).

## References

- DEC-0467 (delete the open-PR limit and park), DEC-0373, DEC-0396, DEC-0433, DEC-0048.
- AISDLC-877 (`kpi/pr-throughput.ts`), AISDLC-831 (`kpi/closed-unmerged.ts`), AISDLC-1502.
- `docs/operations/kpi.md`, `spec/metrics.md`.
- RFC-0033, RFC-0049, RFC-0050, RFC-0054, RFC-0056, RFC-0057 (reserved), RFC-0058.

## Sign-Off

| Role | Owner | Status | Date |
|---|---|---|---|
| Engineering | Dominique Legault | ✅ Signed (six OQs resolved through the full rubric; KPI evaluation and episode open/close are deterministic code, the dispatch model only diagnoses and records) | 2026-12-07 |
| Operator | Dominique Legault | ✅ Signed (every resolution answered by the operator and recorded under its question with its Check; no KPI blocks work, and a pause stays the planner's board hold) | 2026-12-07 |
| Product | | pending | |
| Design | | pending | |

## Revision History

- 2026-12-04: Draft v0.1 from the operator's direction and a read-only survey of `main`.
- 2026-12-07: v0.2, all six Open Questions resolved by operator walkthrough through the
  decision rubric (Ready for Review), then Signed Off (Engineering + Operator) the same day
  on the operator's instruction to file and dispatch the phase tasks.
- 2026-12-29: Implemented. All four phases are built and run on the dispatch tick (AISDLC-1531 to
  AISDLC-1534). The one time-to-land episode so far, DEC-0702, has no recorded acknowledgement.
