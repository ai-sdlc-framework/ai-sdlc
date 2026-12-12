---
id: RFC-0065
title: Native tracker-issue execution on the dispatch board
status: Draft
lifecycle: Draft
author: 'Dominique Legault'
created: 2026-12-12
updated: 2026-12-12
targetSpecVersion: v1alpha1
requires: []
assumes: [RFC-0003, RFC-0011, RFC-0041, RFC-0048, RFC-0051, RFC-0060]
runtimeEvidence: []
requiresDocs:
  - operator-runbook
  - concept
deferredDocs: true
deferredDocsDeadline: 2027-03-31
---

# RFC-0065: Native tracker-issue execution on the dispatch board

**Status:** Draft (v0.1, 2026-12-12). One choice was made by the operator on 2026-12-09 in the enterprise repository and is recorded under "Operator direction"; nine Open Questions remain.
**Lifecycle:** Draft
**Author:** Dominique Legault
**Created:** 2026-12-12
**Updated:** 2026-12-12
**Target Spec Version:** v1alpha1

> Draft from the operator's go of 2026-12-12, given in the planner session. The request
> comes from the enterprise repository: its RFC-0001 Open Question OQ-R4-1 ("How does a
> claimed tracker issue become a backlog task on the host?") was answered by the operator
> on 2026-12-09 as "upstream runs tracker issues natively" (enterprise DEC-0103), and that
> answer named this RFC. The enterprise task ENT-3 (the scheduler-fleet plugin) does not
> itself ask for tracker issues; it can claim only from Backlog.md tenants until this RFC
> lands. The facts below come from one read-only investigation of `main` at `fc73cc343`
> and of the enterprise checkout on 2026-12-12; inferences are marked.

## Summary

A work item on the dispatch board is a backlog task file, and nothing else. `enqueue`
refuses an id with no file under `backlog/tasks/`, the manifest requires a task file path,
"landed" means that file sits under `backlog/completed/` on `main`, and the merge gate
refuses a pull request whose branch does not carry a backlog task id.

A second path exists beside the board: `/ai-sdlc execute gh:<n>` runs one GitHub issue end
to end with the issue as the source of truth and no backlog file. It is not on the board,
it works only inside this repository, and its trust gate reads a GitHub-only field.

This RFC proposes to make a tracker issue a first-class work item of the board:

1. **A typed work-item reference**, `{source, key}`, accepted wherever a task id is
   accepted today.
2. **A source adapter contract** with GitHub Issues, Jira and Linear implementations, used
   to read an issue's specification and to write its state back.
3. **A specification snapshot** written into the task branch, so a worktree built from
   `origin/main` can read what it is to build.
4. **A trust gate per source that fails closed**, and a stated rule for who may merge
   tracker-sourced work.
5. **Board support**: enqueue, eligibility, the landed check and the merge gate learn the
   second kind of work item.

Backlog.md stays a supported source and stays the source this repository uses for itself.

## Motivation

### What exists today

- **The board takes backlog tasks only.** `enqueueTasks` throws "no backlog task file found
  for <id>" (`pipeline-cli/src/dispatch/enqueue.ts:98-99`); the manifest type requires
  `spec.taskFile` (`dispatch/types.ts:50`); dependencies come from the task file's front
  matter (`enqueue.ts:61-69`).
- **Landing is a file move.** A task has landed when its file is under `backlog/completed/`
  on `main` (`dispatch/retire-landed.ts:49-51, 310-322`). Step 10 does the move
  (`steps/10-finalize.ts:149-160`) and skips it for a GitHub issue (`:196, 241-242`).
- **The merge gate needs a backlog id.** `deriveTaskId` states that "`issue-N` /
  `gh-issue-N` style ids never qualify" (`governance/merge-if-eligible.ts:773-795`), and
  work whose source kind is `gh-issue` is never merged by an agent (`:1146-1153`, RFC-0048
  OQ-2).
- **The GitHub issue path is a side door.** `pipeline-cli/src/next-step/gh-issue.ts` runs
  the pipeline with `sourceKind: 'gh-issue'` and the task id `gh-issue-<n>`. It requires
  `dogfood/dist/dispatch-from-issue.js` and otherwise reports "This path is not available
  outside the ai-sdlc repository" (`:86-91`). Its trust gate is the author association
  OWNER, MEMBER or COLLABORATOR, or the `execute-approved` label (`:102-112`). Step 4
  writes a synthetic task file and Step 13 removes it.
- **Jira and Linear adapters exist but the pipeline does not use them.** The reference
  library has an `IssueTracker` interface (`reference/src/adapters/interfaces.ts:62-71`)
  with GitHub, Jira, Linear and Backlog.md implementations, used only by the older
  orchestrator (`orchestrator/src/adapters.ts:322-379`). `pipeline-cli/src` has no
  reference to it. The enterprise repository has a second, narrower contract,
  `IssueStateAdapter`, whose issue type has no body field.

### The specific obstacles

- **Id collision.** The execute argument parser treats anything matching
  `/^[A-Za-z][A-Za-z0-9]*-\d+(\.\d+)*$/` as a backlog task
  (`next-step/args.ts:35`). A Jira key `PROJ-123` and a Linear key `ENG-12` both match.
- **Id rejection.** The board's `TASK_ID_RE` (`dispatch/board.ts:85`) requires an
  upper-case prefix, so it rejects `gh-issue-12` and accepts `PROJ-123` as if it were a
  backlog task. The pattern is imported by 19 dispatch and hierarchy files, and about 20
  more places hard-code a task-id pattern of their own.
- **No specification on `main`.** The executor builds its worktree from `origin/main`. A
  backlog task's text is there; an issue's text is not.
- **No trust signal outside GitHub.** Jira and Linear have no author association. The one
  gate that exists cannot be applied to them.
- **No readiness check for other sources.** The Definition-of-Ready input accepts
  `github`, `backlog`, `forge` and `slack` (`dor/types.ts:37`). Step 1 requires at least
  one acceptance criterion written as `- [ ] #N` (`steps/01-validate.ts:105-115`).

### Why not mirror issues into the backlog

The enterprise decision considered and rejected two mirror designs (a host-local mirror
file; a mirror task filed by the coordinator). Both keep a second copy of every issue, and
the copy has to be kept in step with the tracker by something. This RFC takes the
rejection as given (see "Operator direction").

### Decisions this RFC must respect

- **RFC-0048 OQ-2:** the merge trust tier is the work item's source kind, and work from a
  GitHub issue is never merged by an agent. Changing that for any source loosens a
  control and needs its own decision record.
- **RFC-0041 and RFC-0051:** the board is local to one machine, claims are atomic renames,
  and a brief is the unit of hand-off. Claiming across machines is the enterprise
  scheduler's subject, not this RFC's.
- **RFC-0011:** one `evaluateIssue()` behind per-source ingress shims.
- **RFC-0013 and RFC-0060 disagree** on where tracker adapters live. RFC-0013 lists
  GitHub, Linear and Jira adapters in the open-source edition; the sketch in RFC-0060
  (Draft, undecided) puts "adapters for Jira, Linear, GitHub Issues, ServiceNow and ADO"
  in the enterprise scope and keeps only the contract and the Backlog.md adapter here.
  OQ-3 settles it.
- **Dependency limits and credentials:** a tracker token is a credential and a tracker's
  rate limit is a dependency limit. Both are the operator's (class c).

## Operator direction (2026-12-09)

Recorded in the enterprise catalog as DEC-0103 (enterprise RFC-0001 OQ-R4-1, option d):
upstream runs tracker issues natively. The answer scopes this RFC as: a typed issue
reference `{source, key}`; Jira and Linear adapters next to the existing GitHub issue
path; a fail-closed trust gate per source; and the issue's specification snapshotted into
the task branch. It is falsified, in its own words, "if RFC-0065 is declined or scoped to
GitHub only".

That record lives in the enterprise repository. It is not a decision record on this
repository's `main`, so it is recorded here as direction and still needs a record in this
catalog, filed during the walkthrough.

## Goals

- A tracker issue can be queued, claimed, executed, reviewed and landed on the board
  without a backlog file being written for it by a person or a second system.
- GitHub Issues, Jira and Linear are supported; a further source is added by implementing
  one contract.
- The GitHub issue path works in any repository that has the plugin, not only this one.
- No source is trusted by default. A source with no configured gate cannot execute.
- Backlog.md behaviour is unchanged for repositories that use it.
- The enterprise scheduler hook can hand the board a tracker reference in its `enqueue`
  call.

## Non-Goals

- Claiming across machines, tenants or a fleet (enterprise RFC-0001).
- Syncing a tracker into the backlog or the backlog into a tracker.
- Triage or admission scoring of a tracker's whole queue (RFC-0008 keeps that).
- Creating issues in a tracker from agent findings (RFC-0024 keeps that).
- ServiceNow and Azure DevOps adapters.
- Changing how this repository tracks its own work.

## Proposal

### 1. The work-item reference

A work item is `{source, key}`. `source` is one of `backlog`, `github`, `jira`, `linear`;
`key` is the tracker's own id. The written form, the id the board uses for file names and
the branch name are OQ-1. A bare `PROJ-123` keeps meaning a backlog task, so no existing
command changes meaning.

### 2. The source adapter

One contract with two halves:

- **Read:** fetch one issue as a task specification (title, description, acceptance
  criteria, state, links to other issues) plus the facts the trust gate needs (who wrote
  it, who last edited it, labels or fields).
- **Write back:** record the claim, link the pull request, and mark the issue done or
  failed.

Which existing contract this is built on is OQ-2; where each adapter is published is OQ-3.
Sizes are capped as the GitHub path caps them today (title 500 bytes, description 20,000
bytes), and issue text reaches the developer prompt fenced as untrusted, as it does today.

### 3. The specification snapshot

At claim time the adapter's read is written to a file in the task branch. The executor,
the reviewers and the merge gate read that file, never the tracker. Where the file lives,
whether it lands on `main`, and what happens when the issue is edited after the claim are
OQ-4.

### 4. Trust and merge

Each source has a gate, configured in the repository, that decides whether an issue may
execute at all. No configuration means refusal. The shape of the gate for a source with
no author association is OQ-5. Whether tracker-sourced work can ever be merged by an
agent is OQ-6; until it is answered, the rule of RFC-0048 OQ-2 extends to every tracker
source unchanged.

### 5. The board

- The manifest carries the reference and the snapshot path in place of `spec.taskFile`.
- `enqueue` accepts a tracker reference when its source is configured and its gate passes.
- Eligibility, dependency order and the landed check stop assuming a backlog file (OQ-7,
  OQ-8).
- The merge gate derives a work-item id from a tracker branch.
- The task-id patterns hard-coded across the dispatch, hierarchy, usage and hook code are
  replaced by one exported parser.

### 6. The GitHub path leaves `dogfood/`

`fetchGhIssueAsTaskSpec` moves into the package the plugin ships, behind the adapter
contract. `gh:<n>` keeps working and becomes one source among several.

## Design Details

### Schema Changes

- Dispatch manifest: a `spec.source` block (`source`, `key`, `url`, `snapshotPath`,
  `snapshotAt`); `spec.taskFile` becomes optional and exactly one of the two is required.
- `sourceKind` union: `'backlog' | 'gh-issue'` grows to cover the new sources (naming per
  OQ-1).
- A repository configuration block for sources and their gates (file and shape per OQ-5).
- Definition-of-Ready `IssueInput.source` gains `jira` and `linear`.

### Behavioral Changes

- `enqueue`, `claimNext`, `retire-landed`, the reconciler and `cli-merge-if-eligible`
  handle both kinds of work item.
- Steps 1, 4, 10, 11 and 13 branch on the source through the adapter, not on the literal
  `gh-issue`.
- The scheduler hook's `guardEnqueue` passes a reference across its boundary.

### Migration Path

Additive. A repository with no source configuration behaves exactly as today. The existing
`gh:<n>` form and its `execute-approved` label keep working; its gate moves into
configuration with the present rule as the default for GitHub.

## Backward Compatibility

Backlog task ids, manifests already on a board, branch names and the merge gate's handling
of backlog work do not change. A manifest written before this RFC has `spec.taskFile` and
no `spec.source`, which stays valid.

## Alternatives Considered

### Alternative 1: A host-local mirror task file

The enterprise planner's own recommendation (DEC-0103 option a): the hook's `enqueue`
call carries a backlog-shaped file for the issue. Smallest change here. Rejected by the
operator: every issue then has two copies and the mirror has no owner in this repository.

### Alternative 2: The coordinator files a mirror task

DEC-0103 option b. Rejected for the same reason, and the plugin has no push.

### Alternative 3: Backlog.md only

DEC-0103 option c. Keeps the board simple and leaves every adopter who works in Jira,
Linear or GitHub Issues without a board.

### Alternative 4: GitHub Issues only

Put only the existing `gh:<n>` path on the board. The enterprise decision names this as
the outcome that falsifies it.

### Alternative 5: Revive the orchestrator's tracker routing

`orchestrator/src/adapters.ts` already routes by prefix to Jira, Linear and Backlog.md.
It predates the board, the session hierarchy and the trust rules of RFC-0048, and nothing
in `pipeline-cli` calls it.

## Implementation Plan

Phases, to be turned into tasks after the Open Questions are resolved:

1. One work-item id parser; replace the hard-coded patterns (no behaviour change).
2. The adapter contract; move the GitHub issue fetch out of `dogfood/` behind it.
3. Snapshot at claim; manifest `spec.source`; `enqueue` and `claimNext` for GitHub issues.
4. Landed check, reconciler and merge gate for a tracker work item (per OQ-6, OQ-7).
5. Source configuration and the trust gates (per OQ-5); Security review.
6. Jira and Linear adapters (placement per OQ-3); Definition-of-Ready sources (per OQ-8).
7. Scheduler hook passes a reference; operator runbook and concept page; `doctor` check.

## Assumptions

- The reference library's Jira and Linear adapters return a usable description (the Jira
  one converts from the Atlassian document format); they are marked `alpha` and were not
  run in this investigation.
- A tracker work item can be told apart from a backlog task at every one of the
  hard-coded pattern sites by one shared parser (inferred from reading the sites; phase 1
  settles it).
- The enterprise hook needs nothing from this RFC beyond the reference shape that
  `enqueue` takes (stated by enterprise RFC-0001 r4; not confirmed with its planner).

## Context

No knowledge entries matched (`cli-context query "tracker issue execution jira linear"`,
`"github issue trust gate untrusted run"`, `"open source enterprise boundary adapters"`,
2026-12-12). Sources: the planner session of 2026-12-12 and its read-only investigation;
enterprise RFC-0001 r4 (OQ-R4-1) and enterprise DEC-0103 with its evidence ledger;
RFC-0003, RFC-0008, RFC-0011, RFC-0013, RFC-0024, RFC-0041, RFC-0048, RFC-0051, RFC-0060;
tasks AISDLC-720 and AISDLC-1513.

## Open Questions

### OQ-1: The written form and the board id of a tracker work item

Open: (a) a prefixed form everywhere, `jira:PROJ-123`, `linear:ENG-12`, `gh:123`, with a
file-safe board id derived from it; (b) the tracker's bare key, with the source resolved
from a configured map of prefixes to sources (as the orchestrator does), which makes a
collision with the backlog prefix a configuration error; (c) a board-local id minted at
enqueue, with the reference kept only in the manifest. Bears on branch names, the merge
gate's id derivation, usage attribution and every pattern site.

### OQ-2: Which adapter contract

Open: (a) the reference library's `IssueTracker`, used as it is; (b) a new, narrow
contract in `pipeline-cli` (read one issue, write back three events), with the reference
adapters wrapped; (c) the enterprise `IssueStateAdapter`, widened to carry a body, since
RFC-0060 already says this repository holds that contract. Also open: whether two
contracts for the same trackers may continue to exist.

### OQ-3: Which adapters are open source

Open: (a) the contract and all three adapters here, as RFC-0013 lists them; (b) the
contract, Backlog.md and GitHub Issues here, Jira and Linear in the enterprise repository,
towards the sketch in RFC-0060; (c) the contract only, every adapter outside. The
operator's boundary rule of 2026-12-12 (enterprise means collaborative across a team, or
server-side resources that cost money) is recorded in RFC-0066, not yet in a decision
record. Also open: the amendment to RFC-0013 or RFC-0060 that the answer implies.

### OQ-4: The specification snapshot

Open: where the file lives; whether it (a) lands on `main` with the pull request as the
record of what was built, (b) lives in the branch and is removed before the merge, as the
synthetic file is today, or (c) stays out of git, in the board directory, and is copied
into the worktree. Also open: what happens when the issue is edited after the claim
(ignore, refuse to continue, or re-snapshot and re-run the gate), and whether tracker
text that lands on `main` needs redaction.

### OQ-5: The trust gate for a source with no author association

Open: (a) a list of permitted tracker accounts in a repository file on `main`, in the
manner of `.ai-sdlc/trusted-reviewers.yaml`; (b) a label or field on the issue that only
permitted people can set, checked through the adapter, as `execute-approved` works today;
(c) no issue is trusted by its origin: the planner admits each one to a brief, and the
brief on the board is the approval. Also open: whether the gate is re-checked at claim
time, and which record the Security reviewer signs.

### OQ-6: Who may merge tracker-sourced work

Open: (a) never an agent, the rule of RFC-0048 OQ-2 extended to every source; (b) an agent
may, when the issue passed a configured gate of OQ-5 and the repository's
`governance.allowMerge` permits it; (c) per source, set in configuration. Options (b) and
(c) loosen a recorded control and need a decision record of their own.

### OQ-7: Landing and write-back

Open: what marks a tracker work item as landed, now that no file moves to
`backlog/completed/`: (a) the merged pull request alone, found by the reconciler; (b) the
snapshot file on `main` (which fixes OQ-4 to option a); (c) the tracker's own state, read
back. Also open: what is written to the tracker and when (the claim, the pull request
link, done, failed), whether a write-back failure blocks the board, and whether a
tracker's "done" state is set by the agent or left to the tracker's own automation.

### OQ-8: Readiness and dependencies

Open: whether a tracker issue must carry acceptance criteria in a fixed form before it
can be queued, and where they are read from (a description section, a tracker field, a
checklist); how "Needs Clarification" is expressed in Jira and Linear; and whether
dependencies come from the tracker's links, from the brief only, or both. Also open: a
dependency between a tracker item and a backlog task.

### OQ-9: How a tracker item reaches the board, and with whose credentials

Open: (a) only by a planner brief that names references; (b) also by a saved query or
label that feeds the queue; (c) only through the scheduler hook. Also open: where the
tracker token is read from, how a tracker's rate limit is reported (a dependency limit,
so an operator decision before any throttle), and the behaviour when the tracker cannot
be reached at claim time.

## Sign-Off

| Role | Owner | Status | Date |
|---|---|---|---|
| Engineering | | pending | |
| Operator | | pending | |
| Product | | pending | |
| Security | | pending | |

## Revision History

- 2026-12-12: Draft v0.1 from the operator's go and one read-only investigation. Operator
  direction recorded from enterprise DEC-0103: upstream runs tracker issues natively.

## References

- `pipeline-cli/src/next-step/args.ts`, `pipeline-cli/src/next-step/gh-issue.ts`, `dogfood/src/dispatch-from-issue.ts`
- `pipeline-cli/src/dispatch/enqueue.ts`, `pipeline-cli/src/dispatch/board.ts`, `pipeline-cli/src/dispatch/types.ts`, `pipeline-cli/src/dispatch/retire-landed.ts`
- `pipeline-cli/src/governance/merge-if-eligible.ts`, `pipeline-cli/src/hierarchy/scheduler-hook.ts`
- `pipeline-cli/src/dor/types.ts`, `pipeline-cli/src/steps/01-validate.ts`
- `reference/src/adapters/interfaces.ts`, `reference/src/adapters/jira/`, `reference/src/adapters/linear/`, `orchestrator/src/adapters.ts`
- RFC-0003, RFC-0008, RFC-0011, RFC-0013, RFC-0024, RFC-0041, RFC-0043, RFC-0048, RFC-0051, RFC-0060, RFC-0066 (Draft)
- Enterprise repository: RFC-0001 r4 (OQ-R4-1), DEC-0103 and `.ai-sdlc/decisions/evidence/DEC-0103.json`, task ENT-3
