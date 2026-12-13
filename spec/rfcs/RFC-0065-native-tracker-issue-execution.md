---
id: RFC-0065
title: Native tracker-issue execution on the dispatch board
status: Ready for Review
lifecycle: Ready for Review
author: 'Dominique Legault'
created: 2026-12-12
updated: 2026-12-13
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

**Status:** Ready for Review, signed by Engineering + Operator + Security (v0.2, 2026-12-13): the operator answered all nine Open Questions on 2026-12-13 (DEC-0495 to DEC-0503), each on a question with a passing evidence ledger. OQ-1: a tracker item is written `source:key` and its board id is `SOURCE-KEY`. OQ-2: a new narrow contract in `pipeline-cli` wraps the reference adapters. OQ-3: the contract and the GitHub Issues, Jira and Linear adapters are open source. OQ-4: one redacted snapshot file per item lands on `main`. OQ-5: a list of permitted tracker accounts per source, read from `main`. OQ-6: whether an agent may merge tracker work is set per source in repository configuration, default never (the planner had recommended never for every source). OQ-7: landed means the snapshot file is on `main`; write-back is comments only. OQ-8: an "Acceptance criteria" checklist is required; dependencies come from the brief. OQ-9: items reach the board by brief, scheduler hook or direct `execute`; the token is an environment variable. The resolutions of OQ-1, OQ-3, OQ-7 and OQ-8 are provisional until the Product owner reviews them.
**Lifecycle:** Ready for Review (signed by Engineering + Operator + Security, 2026-12-13; Product pending; the move to Signed Off follows in its own PR, since the lifecycle moves one step at a time)
**Author:** Dominique Legault
**Created:** 2026-12-12
**Updated:** 2026-12-13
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
  writes a marker file (id, title, permitted external paths) only when the issue names
  permitted external paths, and it is removed before the push; no issue text reaches a
  branch today (corrected 2026-12-13).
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
  `github`, `backlog`, `forge` and `slack` (`dor/types.ts:37`). Step 1 refuses a task with
  no acceptance criterion (`steps/01-validate.ts`); the GitHub issue path inserts one
  placeholder criterion when the issue has none (`dogfood/src/dispatch-from-issue.ts`;
  corrected 2026-12-13).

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

That record lives in the enterprise repository. In this repository's catalog the direction
is carried by the operator's nine answers of 2026-12-13, DEC-0495 to DEC-0503 (scope
`rfc:RFC-0065`), and by the operator's sign-off of this RFC; no separate record restates
DEC-0103.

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
- A repository configuration block for sources and their gates, read from `main` only
  (resolved 2026-12-13): per source, the permitted tracker accounts (OQ-5), the name of
  the environment variable that holds the token (OQ-9), and whether an agent may merge
  that source's work, default never (OQ-6). The file name is fixed by phase 5.
- Dispatch manifest: `spec.source.snapshotSha256`, the hash of the snapshot file at claim,
  which the reviewers compare (resolved 2026-12-13, OQ-4).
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

Phases, as resolved on 2026-12-13 (one task per phase):

1. One exported work-item id parser (`source:key`, board id `SOURCE-KEY`, reserved
   prefixes `GH`, `JIRA`, `LINEAR`); replace the hard-coded patterns; a check that fails
   on a task-id pattern outside the parser (OQ-1). No behaviour change for backlog ids.
2. The board's adapter contract in `pipeline-cli` (one read with a required author, the
   write-back comment calls); the GitHub wrapper; the GitHub issue fetch moves out of
   `dogfood/` behind it (OQ-2).
3. Snapshot at claim into `.ai-sdlc/work-items/<board-id>.md` with secret redaction and a
   snapshot hash in the manifest; manifest `spec.source`; the "Acceptance criteria"
   parser and the refusal comment; `enqueue` and `claimNext` for GitHub issues; the held
   reason for an unreachable tracker (OQ-4, OQ-8, OQ-9).
4. Landed check on the snapshot file, reconciler and merge gate for a tracker work item;
   write-back comments with failures reported and never blocking; the per-source merge
   setting, read from `main`, default never, with a test that every tracker source kind
   is refused by default (OQ-6, OQ-7).
5. Source configuration on `main` and the trust gate (permitted accounts per source, the
   token's environment variable name), called at enqueue and at claim; a recorded run of
   the gate against real issues before it ships (OQ-5, OQ-9).
6. Jira and Linear wrappers in this repository; Definition-of-Ready sources `jira` and
   `linear`; the first live run against each tracker (OQ-3, OQ-8).
7. Scheduler hook passes a reference; direct `execute` of a reference; operator runbook
   and concept page; `doctor` check (OQ-9).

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

**Resolution (2026-12-13, operator; DEC-0495, ledger `.ai-sdlc/decisions/evidence/DEC-0495.json`):** **Option (a): the prefixed form, with a derived board id.**
Evidence: `.ai-sdlc/decisions/evidence/DEC-0495.json`
A tracker item is written `source:key` (`gh:123`, `jira:PROJ-123`, `linear:ENG-12`) in
commands, briefs, manifests and logs. Its board id is the same thing upper-cased with a
hyphen (`GH-123`, `JIRA-PROJ-123`, `LINEAR-ENG-12`), and that id lower-cased is used in the
branch and worktree name. One exported parser converts both ways. `GH`, `JIRA` and `LINEAR`
are reserved: a repository whose backlog prefix is one of them is refused. A bare `PROJ-123`
keeps meaning a backlog task. **Requirement:** section 1 and the operator direction; it
cannot be deleted, because the execute pattern reads `PROJ-123` as a backlog task and the
board pattern rejects `gh-issue-12`. **Substrate found:** `TASK_ID_RE` already accepts
`GH-123` and `JIRA-PROJ-123`; the merge gate's `deriveTaskId` builds its pattern from the
backlog prefix, so `GH-123` does not derive as a backlog id; the reconciler's branch
pattern matches neither form and is one of the sites the parser replaces. **Change from
today:** the GitHub id changes from `gh-issue-<n>` to `GH-<n>`. **Counter-argument:** "the
bare key is what people type and what the orchestrator already does." Rebuttal: the merge
trust tier depends on the source, and under a prefix map a configuration change would
change which ids count as trusted backlog work; a bare-key input alias can be added later
without changing the board id. **Selected over (b) and (c) because** the source is readable
from the id with no configuration and a branch can be traced to its issue on any machine.
**Depends on:** `TASK_ID_RE` (exists, `pipeline-cli/src/dispatch/board.ts`); the shared
parser and the check that fails on a pattern outside it (undefined, phase 1). **Check:**
adopters' tracker keys are upper-case letters and digits only; falsified by a Jira project
key with an underscore, which the parser refuses at enqueue rather than mangle.
**Provisional:** the id form is adopter-facing; Product owner review pending.

### OQ-2: Which adapter contract

Open: (a) the reference library's `IssueTracker`, used as it is; (b) a new, narrow
contract in `pipeline-cli` (read one issue, write back three events), with the reference
adapters wrapped; (c) the enterprise `IssueStateAdapter`, widened to carry a body, since
RFC-0060 already says this repository holds that contract. Also open: whether two
contracts for the same trackers may continue to exist.

**Resolution (2026-12-13, operator; DEC-0496, ledger `.ai-sdlc/decisions/evidence/DEC-0496.json`):** **Option (b): a new, narrow contract in `pipeline-cli`, with the reference adapters wrapped.**
Evidence: `.ai-sdlc/decisions/evidence/DEC-0496.json`
(Asked as option A of the question put to the operator.) The contract reads one issue as a
task specification with the facts the trust gate needs, and writes events back to it. The
author is a required field, and the gate refuses an issue without one. Two contracts for
the same trackers continue to exist: the reference `IssueTracker` stays the general tracker
client, and the new one is the board's port onto it. Option (a), `IssueTracker` used as it
is, was not offered: its `Issue` type has no author field, so the trust gate could not be
built on it. **Requirement:** section 2; it cannot be deleted, because `pipeline-cli/src`
has no reference to `IssueTracker` and the GitHub issue path loads its fetch from
`dogfood/dist/`. **Substrate found:** the reference `Issue` has no author, editor,
acceptance-criteria or link field; `IssueStateAdapter` exists in this repository only as
text in RFC-0060 (Draft) and has no method that returns an issue's text. **Counter-argument:**
"it is a second abstraction over the same trackers, and RFC-0060 already names a contract
this repository is meant to hold." Rebuttal: the board's need is small and specific and
neither existing contract carries the trust facts; when RFC-0060 is walked, its contract
can be defined as an extension of this one. **Selected over extending `IssueTracker`
because** every implementer would carry eight methods and a public type would change for
every other user, **and over `IssueStateAdapter` because** it rests on a Draft RFC and its
claim methods cover claiming across machines, a non-goal here. **Depends on:** the reference
adapters (exist, `reference/src/adapters/`); the contract and its GitHub wrapper (undefined,
phase 2). **Check:** the reference Jira and Linear adapters work against a live tracker
(read, not run); falsified by the first live run in phase 6, in which case the wrapper
calls the tracker's API directly and the contract does not change. **Owed:** the enterprise
planner is told the outcome, on the operator's go on the wording.

### OQ-3: Which adapters are open source

Open: (a) the contract and all three adapters here, as RFC-0013 lists them; (b) the
contract, Backlog.md and GitHub Issues here, Jira and Linear in the enterprise repository,
towards the sketch in RFC-0060; (c) the contract only, every adapter outside. The
operator's boundary rule of 2026-12-12 (enterprise means collaborative across a team, or
server-side resources that cost money) is recorded in RFC-0066, not yet in a decision
record. Also open: the amendment to RFC-0013 or RFC-0060 that the answer implies.

**Resolution (2026-12-13, operator; DEC-0497, ledger `.ai-sdlc/decisions/evidence/DEC-0497.json`):** **Option (a): the contract and all three adapters (GitHub Issues, Jira, Linear) are in this repository.**
Evidence: `.ai-sdlc/decisions/evidence/DEC-0497.json`
The tier boundary sketch in RFC-0060, which puts tracker adapters in the enterprise scope,
is amended to match when RFC-0060 is walked. The sentence above that the boundary rule is
"not yet in a decision record" is out of date: DEC-0487 records it. **Requirement:** the
operator's boundary rule (DEC-0487) and the operator direction; the question cannot be
deleted, because RFC-0060's sketch and this repository's contents disagree. **Substrate
found:** the Jira, Linear and GitHub adapters are already in `reference/src/adapters/`, and
they read their token from an environment variable on the machine that runs them.
**Counter-argument:** "Jira and Linear are what companies use, so the adapters are the most
natural thing to sell." Rebuttal: under DEC-0487 an adapter is a client that runs on the
adopter's machine with the adopter's token, so it needs no paid server-side resource, and
reading one issue is not collaboration across a team; many machines sharing one queue
stays enterprise. **Selected over (b) and (c) because** an open-source adopter on Jira or
Linear would otherwise have no board, and code already here would have to be removed.
**Depends on:** DEC-0487 (exists); the RFC-0060 amendment (owed when RFC-0060 is walked; a
pointer to this resolution is added to RFC-0060 in the same pull request). **Check:** the
two tests of DEC-0487 are the whole rule for this case; falsified by the operator wanting
Jira and Linear in the paid tier although neither test applies. **Provisional:** the
placement is adopter-facing and commercial; Product owner review pending.

### OQ-4: The specification snapshot

Open: where the file lives; whether it (a) lands on `main` with the pull request as the
record of what was built, (b) lives in the branch and is removed before the merge, as the
synthetic file is today, or (c) stays out of git, in the board directory, and is copied
into the worktree. Also open: what happens when the issue is edited after the claim
(ignore, refuse to continue, or re-snapshot and re-run the gate), and whether tracker
text that lands on `main` needs redaction.

**Resolution (2026-12-13, operator; DEC-0498, ledger `.ai-sdlc/decisions/evidence/DEC-0498.json`):** **Option (a): one file in the task branch that lands on `main`, redacted.**
Evidence: `.ai-sdlc/decisions/evidence/DEC-0498.json`
At claim time the issue is written to `.ai-sdlc/work-items/<board-id>.md` (title,
description, acceptance criteria, the reference, the issue URL, the time of the snapshot).
The file lands on `main` with the pull request. Its text passes through the existing secret
redaction before it is written. An edit to the issue after the claim does not reach a
running task: the snapshot is the specification, and a planner re-entry takes a new
snapshot and runs the trust gate again. The manifest records the snapshot's hash and the
reviewers compare it, so a developer agent cannot edit the snapshot to match what it built.
**Requirement:** section 3; it cannot be deleted, because the executor builds its worktree
from `origin/main`, where an issue's text is not. **Substrate found:** the secret redaction
function exists (`pipeline-cli/src/dor/secret-redact.ts`) and the GitHub issue path does
not call it; the board directory is ignored by git, so a file kept only there cannot be
read in CI. **Counter-argument:** "it recreates the mirror the operator rejected."
Rebuttal: the snapshot is written once and never kept in step with the tracker, which was
the objection to a mirror. **Selected over (b) and (c) because** the repository keeps a
record of what was built and a check in CI can read it. **Depends on:** secret redaction
and the size caps (exist); the snapshot writer, the directory and the manifest hash
(undefined, phase 3). **Check:** adopters accept the text of their tracker issues being
committed to the repository the work lands in; falsified by an adopter whose repository is
more widely readable than their tracker, in which case only a short record (reference,
URL, content hash, time) lands on `main`. **Security:** reviewed and signed by the operator
as Security owner on 2026-12-13.

### OQ-5: The trust gate for a source with no author association

Open: (a) a list of permitted tracker accounts in a repository file on `main`, in the
manner of `.ai-sdlc/trusted-reviewers.yaml`; (b) a label or field on the issue that only
permitted people can set, checked through the adapter, as `execute-approved` works today;
(c) no issue is trusted by its origin: the planner admits each one to a brief, and the
brief on the board is the approval. Also open: whether the gate is re-checked at claim
time, and which record the Security reviewer signs.

**Resolution (2026-12-13, operator; DEC-0499, ledger `.ai-sdlc/decisions/evidence/DEC-0499.json`):** **Option (a): a list of permitted tracker accounts per source, in a repository file on `main`.**
Evidence: `.ai-sdlc/decisions/evidence/DEC-0499.json`
An issue may execute only when the account that created it is on the list. The gate reads
the list from `main`, never from the task branch; it runs at enqueue and again at claim, on
the same read that produces the snapshot. A source with no list refuses every issue. A
tracker that cannot report who created an issue stays refused. GitHub keeps its present
rule (author association, or the `execute-approved` label) as its default. Phase 5 adds
the editors of the description to the same check where the tracker reports them.
**Requirement:** section 4; it cannot be deleted, because issue text is written outside the
repository and becomes the task specification. **Substrate found:** the GitHub gate tests
that the `execute-approved` label is present, not who applied it; `guardEnqueue` has no
trust check of its own; the loader of `.ai-sdlc/trusted-reviewers.yaml` returns an empty
list when the file is missing, which is the deny-by-default pattern taken here.
**Counter-argument:** "the creator may be the wrong field: where a tracker lets another
person edit the description, a listed creator does not prove listed text." Rebuttal: the
list is the first gate because it fails closed and is decided by code; editors are added
where the tracker reports them. **Selected over (b) because** a tracker label puts the
control outside the repository's review, **and over (c) because** a planner would have to
read untrusted text to judge it and an item queued by the hook has no brief. **Depends
on:** the author field (OQ-2 contract, phase 2); the source configuration file, the gate
and its calls at enqueue and at claim (undefined, phase 5). **Check:** adopters keep the
list current; falsified by an issue that runs from the account of someone who has left.
**Guard:** before the gate ships, phase 5 runs it against real issues from each tracker and
records the result. **Security:** reviewed and signed by the operator as Security owner on
2026-12-13.

### OQ-6: Who may merge tracker-sourced work

Open: (a) never an agent, the rule of RFC-0048 OQ-2 extended to every source; (b) an agent
may, when the issue passed a configured gate of OQ-5 and the repository's
`governance.allowMerge` permits it; (c) per source, set in configuration. Options (b) and
(c) loosen a recorded control and need a decision record of their own.

**Resolution (2026-12-13, operator; DEC-0500, ledger `.ai-sdlc/decisions/evidence/DEC-0500.json`):** **Option (c): per source, set in the repository's configuration, with "never" as the default.**
Evidence: `.ai-sdlc/decisions/evidence/DEC-0500.json`
The planner recommended option (a), never an agent for every source; the operator chose
(c). With no setting, the rule of RFC-0048 OQ-2 applies unchanged: a pull request built
from a GitHub, Jira or Linear issue is merged by a person. A repository may switch agent
merging on for one source; the merge gate then also requires that the issue passed the
trust gate of OQ-5 and that `governance.allowMerge` permits merging. The setting is read
from `main` only, as the merge gate reads its policy, so a task branch cannot change it.
**This loosens a recorded control** (RFC-0048 OQ-2) for every source where it is switched
on; DEC-0500 is the decision record for that, tagged as a weakening. **Requirement:**
RFC-0048 OQ-2; the RFC's goals do not need the rule changed, and the operator chose to
allow it per source. **Substrate found:** the merge gate refuses an untrusted source kind
whatever the CI state, and requires both `governance.allowMerge` and a trusted source kind;
the trust gate of OQ-5 does not exist yet and has never run on a real issue.
**Counter-argument:** "the merge would rest on a gate with no run on real traffic."
Rebuttal: the default is never, the setting is per source, and phase 5's recorded run of
the gate comes before any repository can switch it on. **Selected over (a) because** an
adopter who works only in a tracker gets no unattended landing under it, **and over (b)
because** (b) loosens the rule for every source at once. **Depends on:** the merge gate's
source-kind check and `governance.allowMerge` (exist); the per-source setting and the
tracker source kinds (undefined, phases 4 and 5). **Check:** the setting is protected from
the task branch; falsified by a pull request that changes the setting and is merged under
it. **Guard:** a test that every tracker source kind is refused by the merge gate when the
setting is absent. **Security:** reviewed and signed by the operator as Security owner on
2026-12-13.

### OQ-7: Landing and write-back

Open: what marks a tracker work item as landed, now that no file moves to
`backlog/completed/`: (a) the merged pull request alone, found by the reconciler; (b) the
snapshot file on `main` (which fixes OQ-4 to option a); (c) the tracker's own state, read
back. Also open: what is written to the tracker and when (the claim, the pull request
link, done, failed), whether a write-back failure blocks the board, and whether a
tracker's "done" state is set by the agent or left to the tracker's own automation.

**Resolution (2026-12-13, operator; DEC-0501, ledger `.ai-sdlc/decisions/evidence/DEC-0501.json`):** **Option (b): the snapshot file on `main`; write-back is comments only.**
Evidence: `.ai-sdlc/decisions/evidence/DEC-0501.json`
(Asked as option A of the question put to the operator.) A tracker work item has landed
when its snapshot file (OQ-4) is on `main`. Write-back is two comments: one when the pull
request is opened, with its link, and one when it lands or fails. The agent does not change
the issue's state in Jira or Linear; the adopter's own tracker automation does that. The
GitHub path keeps its `Closes #N` line. A write-back that fails is logged and reported
where the operator sees it, and never blocks the board. **Requirement:** sections 2 and 5;
the landed check cannot be deleted, because retiring a task and releasing the tasks that
wait on it depend on it. **Substrate found:** the backlog check is the same kind of check
(a file under `backlog/completed/` on `main`); the reconciler's landing record lives in the
board directory, not in git; the shared GitHub token has already run out of quota once
(DEC-0445), which counts against a check that needs the API. **Counter-argument:** "it ties
the landed check to a file, and a later cleanup of old snapshots would break it silently."
Rebuttal: the backlog check depends on a file in the same way, and the check needs only
that a file for the item exists on `main`. **Selected over the merged pull request alone
because** that needs the GitHub API and a record outside git, **and over the tracker's
state because** a person closing the issue by hand would mark unmerged work as landed.
**Depends on:** `retire-landed` (exists, to be extended); the adapter's comment call (OQ-2
contract, phase 2); the landed check and the write-back calls (undefined, phase 4).
**Check:** adopters want comments and no state changes; falsified by an adopter with no
tracker integration whose issues stay "in progress" after landing, in which case a
configured transition on landing is added. **Provisional:** what the agent writes into an
adopter's tracker is adopter-facing; Product owner review pending.

### OQ-8: Readiness and dependencies

Open: whether a tracker issue must carry acceptance criteria in a fixed form before it
can be queued, and where they are read from (a description section, a tracker field, a
checklist); how "Needs Clarification" is expressed in Jira and Linear; and whether
dependencies come from the tracker's links, from the brief only, or both. Also open: a
dependency between a tracker item and a backlog task.

**Resolution (2026-12-13, operator; DEC-0502, ledger `.ai-sdlc/decisions/evidence/DEC-0502.json`):** **A fixed "Acceptance criteria" checklist in the description; dependencies from the brief only.**
Evidence: `.ai-sdlc/decisions/evidence/DEC-0502.json`
An issue must carry its acceptance criteria as a checklist under a heading "Acceptance
criteria" in its description, in every tracker. An issue without one is refused at enqueue,
with a comment on the issue that quotes the heading it looked for; no placeholder criterion
is inserted. "Needs Clarification" is expressed in a tracker as that comment plus a label.
Dependencies come from the brief only: the tracker's own links are not read in the first
version, and a dependency between a tracker item and a backlog task is written in the
brief by board id. **Requirement:** Step 1 refuses a task with no acceptance criterion.
**Substrate found:** the GitHub issue path inserts a placeholder criterion today, which
this resolution removes for tracker items on the board; a brief entry's `after` list
already overrides the task file's dependencies at enqueue; the reference `Issue` has no
link field. **Counter-argument:** "a team with years of Jira issues will not rewrite them,
and a tool that refuses their issues will not be tried." Rebuttal: the alternative is
running work with no checkable criteria; the refusal is cheap to fix, and a per-source
field mapping can be added later without changing the default. **Selected over per-source
configuration because** it needs a parser and a configuration per tracker and gives two
sources of ordering that can disagree, **and over no fixed form because** reviewers would
have no criteria to check the work against. **Depends on:** Step 1's check and the brief's
`after` (exist); the criteria parser and the refusal comment (undefined, phases 3 and 6).
**Check:** adopters will add the checklist to the issues they want executed; falsified by
an adopter who keeps criteria in a tracker field and will not duplicate them.
**Provisional:** the required form of an issue is adopter-facing; Product owner review
pending.

### OQ-9: How a tracker item reaches the board, and with whose credentials

Open: (a) only by a planner brief that names references; (b) also by a saved query or
label that feeds the queue; (c) only through the scheduler hook. Also open: where the
tracker token is read from, how a tracker's rate limit is reported (a dependency limit,
so an operator decision before any throttle), and the behaviour when the tracker cannot
be reached at claim time.

**Resolution (2026-12-13, operator; DEC-0503, ledger `.ai-sdlc/decisions/evidence/DEC-0503.json`):** **A brief, the scheduler hook or a direct `execute`; no feed; the token is an environment variable.**
Evidence: `.ai-sdlc/decisions/evidence/DEC-0503.json`
(Asked as option A of the question put to the operator; it is wider than the RFC's option
(a).) A tracker item reaches the board in three ways, each through the trust gate: a
planner brief that names references, the scheduler hook's enqueue call, and a direct
`execute` of one reference. No saved query or label feeds the queue in the first version.
The tracker token is read from an environment variable named in the source's
configuration, on the machine that runs the board; the operator or adopter supplies it.
When a tracker's rate limit is hit, it is reported as a dependency limit for an operator
decision and no throttle is added. When the tracker cannot be reached at claim time, the
claim is refused and the item stays queued, with the reason shown on the board's held line
and in the planner's orientation. **Requirement:** the RFC's goals; the token and the rate
limit are the operator's by rule. **Substrate found:** the reference adapters already read
their token from an environment variable (`reference/src/adapters/resolve-secret.ts`) and
a missing variable is an error; `execute` accepts `gh:<n>` today. **Counter-argument:**
"naming every issue by hand is the work a tracker integration is supposed to remove."
Rebuttal: a feed multiplies two risks that are not yet measured (tracker rate limits and
gate mistakes) and can be added on top once the gate has run on real issues. **Selected
over a saved-query feed because** the board would poll the tracker and the trust gate
would be the only thing between any matching issue and execution, **and over the hook
alone because** the open-source plugin could then not queue a tracker issue. **Depends
on:** brief validation, `guardEnqueue` and `resolve-secret.ts` (exist); the source
configuration and the held reason (undefined, phases 3 and 5); the hook passing a
reference (undefined, phase 7). **Check:** one token per source on the board's machine is
enough; falsified by an adopter whose tracker policy requires each action to be attributed
to a person. **Security:** reviewed and signed by the operator as Security owner on
2026-12-13.

## Sign-Off

| Role | Owner | Status | Date |
|---|---|---|---|
| Engineering | Dominique Legault | ✅ Signed (nine OQs resolved, each on a question with a passing evidence ledger; additive, a repository with no source configuration behaves as today) | 2026-12-13 |
| Operator | Dominique Legault | ✅ Signed (the operator answered all nine questions, DEC-0495 to DEC-0503; tracker tokens and tracker rate limits stay with the operator) | 2026-12-13 |
| Product | | pending | |
| Security | Dominique Legault | ✅ Signed (the operator named themself Security owner on 2026-12-13 and signed: snapshot text on `main` is redacted, OQ-4; the trust gate reads its list from `main` and fails closed, OQ-5; agent merge of tracker work is per source, default never, read from `main`, OQ-6; the token is an environment variable, OQ-9) | 2026-12-13 |

## Revision History

- 2026-12-12: Draft v0.1 from the operator's go and one read-only investigation. Operator
  direction recorded from enterprise DEC-0103: upstream runs tracker issues natively.
- 2026-12-13: v0.2, Ready for Review, signed by Engineering + Operator + Security (Product
  pending); the move to Signed Off follows in its own PR. The
  operator answered all nine Open Questions, one question at a time, each with a passing
  evidence ledger (DEC-0495 to DEC-0503):
  - OQ-1: `source:key`, board id `SOURCE-KEY`, one exported parser, reserved prefixes.
  - OQ-2: a new narrow contract in `pipeline-cli` wrapping the reference adapters; the
    author is a required field.
  - OQ-3: the contract and the GitHub Issues, Jira and Linear adapters are open source;
    RFC-0060's sketch is amended when it is walked.
  - OQ-4: one redacted snapshot file per item lands on `main`; its hash is in the manifest.
  - OQ-5: a list of permitted tracker accounts per source, read from `main` at enqueue and
    at claim; no list refuses.
  - OQ-6: agent merge of tracker work is per source in repository configuration, default
    never (the planner recommended never for every source; DEC-0500 is tagged a weakening).
  - OQ-7: landed means the snapshot file is on `main`; write-back is comments only.
  - OQ-8: an "Acceptance criteria" checklist is required; dependencies from the brief only.
  - OQ-9: brief, scheduler hook or direct `execute`; no feed; the token is an environment
    variable; rate limits go to the operator.
  Two statements of v0.1 were corrected from the substrate survey (the Step 1 criterion
  form and the marker file of the GitHub issue path). The Implementation Plan and the
  Schema Changes are brought in line with the resolutions. The operator named themself
  Security owner and signed that row.

## References

- `pipeline-cli/src/next-step/args.ts`, `pipeline-cli/src/next-step/gh-issue.ts`, `dogfood/src/dispatch-from-issue.ts`
- `pipeline-cli/src/dispatch/enqueue.ts`, `pipeline-cli/src/dispatch/board.ts`, `pipeline-cli/src/dispatch/types.ts`, `pipeline-cli/src/dispatch/retire-landed.ts`
- `pipeline-cli/src/governance/merge-if-eligible.ts`, `pipeline-cli/src/hierarchy/scheduler-hook.ts`
- `pipeline-cli/src/dor/types.ts`, `pipeline-cli/src/steps/01-validate.ts`
- `reference/src/adapters/interfaces.ts`, `reference/src/adapters/jira/`, `reference/src/adapters/linear/`, `orchestrator/src/adapters.ts`
- RFC-0003, RFC-0008, RFC-0011, RFC-0013, RFC-0024, RFC-0041, RFC-0043, RFC-0048, RFC-0051, RFC-0060, RFC-0066 (Draft)
- Enterprise repository: RFC-0001 r4 (OQ-R4-1), DEC-0103 and `.ai-sdlc/decisions/evidence/DEC-0103.json`, task ENT-3
