---
id: RFC-0069
title: Memory lifecycle and the nightly dream, clean up, archive and a reviewed nightly pass over both memory folders
status: Draft
lifecycle: Draft
author: 'Dominique Legault'
created: 2026-12-15
updated: 2026-12-31
targetSpecVersion: v1alpha1
requires: []
assumes: [RFC-0051, RFC-0053, RFC-0064, RFC-0066, RFC-0070]
runtimeEvidence: []
requiresDocs:
  - operator-runbook
  - concept
---

# RFC-0069: Memory lifecycle and the nightly dream, clean up, archive and a reviewed nightly pass over both memory folders

**Status:** Draft (v0.3, 2026-12-31). All six Open Questions are answered: OQ-2 to OQ-6 on 2026-12-15 (DEC-0512 to DEC-0516), and OQ-1 (model, cost and a limit) by the operator on 2026-12-31 (DEC-0790). The design follows a mockup the operator approved on 2026-12-15, together with nine planner defaults approved with it. The new write calls widen the closed write set of DEC-0482, so they need a decision record confirmed by the operator (see "Decisions needed").
**Lifecycle:** Draft
**Author:** Dominique Legault
**Created:** 2026-12-15
**Updated:** 2026-12-31
**Target Spec Version:** v1alpha1

> Draft from the operator's direction of 2026-12-15, given in the planner session. The
> operator asked: "for the memories mockup do a survey of the memories that currently in
> there, the meta data that each memory contains then draft up a new design for the
> memories". Then: "I think a cleanup, and archive functions should be able to be run
> maybe even a daily "Dreaming" cron job that goes through all the days sessions,
> integrates lessons, like the claude code /insights command and cleans up the memories".
> The operator approved the resulting mockup ("looks good") together with the planner's
> defaults. The facts below come from a survey of both memory folders on 2026-12-15 and
> from reading `main`; inferences are marked.

## Summary

Agents keep notes in two memory folders. Nothing keeps those folders healthy. The
project folder has 59 index lines that point to missing files, notes with no frontmatter,
and dozens of links to no note. The desktop app shows each note's file, name,
description, type and size, and nothing else.

Most of the machinery already exists in `pipeline-cli/src/memory-dream/`: a mechanical
pass, a model pass that proposes and a validator that checks, an output folder that is
reviewed before it is swapped in, versions and undo. It runs only when someone types the
command, and it works on one folder.

This RFC proposes four things:

1. **Two named sources.** Session memory and Project memory, each read on its own, with
   handoffs as a separate kind of file.
2. **Clean up, Archive and Restore.** Clean up is the dream's mechanical pass, applied at
   once and undoable. Archive moves a note to `archive/` and out of the index.
3. **The nightly dream.** A scheduled run over both folders that proposes merges,
   archives and lessons drawn from the day's sessions. Nothing changes until the operator
   applies it. Lessons need one Accept each.
4. **App views and write calls.** The Memories view of the mockup, served by new read
   calls and six new write calls. The write calls wait for a decision record that widens
   DEC-0482.

## Relation to RFC-0070

RFC-0070 (signed off 2026-12-28) and this RFC do not overlap: RFC-0070 says where each kind
of fact lives and how it is read, and names the memory folder as the one home of operator
preferences and lessons. This RFC keeps that folder healthy. RFC-0070 changes two things here:

- Memory notes are no longer copied into the knowledge store. AISDLC-1886 removes
  `knowledge/ingest-memory.ts` and reads notes in place as `memory:<file>`; AISDLC-1887 drops
  the `memory` trunk. A lesson accepted here is a note and nothing else, as DEC-0513 chose, and
  the read adapter finds it. The re-ingest after apply and undo goes away with the ingest.
- The memory adapter of AISDLC-1886 must read the same two folders as section 1, and must skip
  `archive/`.

## Motivation

### What exists today

| Part | What it does (read on `main`) |
|---|---|
| `pipeline-cli/src/memory-dream/run.ts`, `runDream` | Mechanical pass, then a model pass with up to 3 attempts (`maxAttempts`), then optional transcript mining. Writes a new folder beside the input (`<dir>.dream-<stamp>`), a `.meta.json` snapshot of every input note's hash, and a report in Markdown and JSON. The input is only read. |
| `mechanical.ts`, `runMechanicalPass` | No model call. Finds unindexed notes, index lines for missing files, invalid frontmatter, dangling `[[links]]` (and which have one unambiguous repair), and long index lines. |
| `build-output.ts`, `buildOutput` | Builds the output: drops index lines for missing files, adds unindexed notes to the index, repairs unambiguous links, writes archived notes to `archive/`. Merged and dropped inputs are left out of the output. Budgets: index 40 lines and 8 KB, each note 4 KB (`DEFAULT_BUDGETS`). |
| `synthesis.ts`, `validatePlan` | The model proposes one of `kept`, `merged`, `archived` or `dropped` per note. Code checks it: notes of type `user` and `reference` are never merged, archived or dropped (`PROTECTED_TYPES` in `notes.ts`), and an archive or drop needs a reason. |
| `claude-synthesizer.ts`, `ClaudeSynthesizer` | Runs `claude -p --model <alias> --output-format json --tools ''` with the prompt on stdin. Default model `sonnet` (`cli/memory-dream.ts`). It removes `CLAUDECODE` from the environment and passes everything else through. |
| `transcripts.ts` | Opt-in mining (`--mine-transcripts`). `collectTranscriptText` reads the newest 5 `*.jsonl` files, capped at 60,000 bytes. The prompt treats the text as untrusted data. `parseProposals` returns proposals with file, name, description, type, body and reason; they reach the output only with `--add-proposals`. |
| `apply.ts`, `applyDream` and `undoDream` | Apply takes a lock file (`<dir>.dream.lock`), copies into the output any note whose hash changed since the run, renames the live folder into `<dir>.dream-versions/v-<stamp>`, renames the output into place, and keeps at least 3 versions (`MIN_KEEP`). Undo renames the newest version back in and saves the current folder as a new version. |
| `recover.ts`, `backup.ts` | Rebuild notes from transcripts into a reviewable folder; a daily copy to `~/.ai-sdlc/memory-backups/<repo-id>/`, keeping 14. `cli-hierarchy up` takes both backups (`hierarchy/write.ts`). |
| `read-seam/memory.ts` | `listMemory` and `showMemory`, served as `memory.list` and `memory.show` by `control-service/src/handlers.ts`. Both read one folder, the one `resolveMemoryDir` returns. |
| `resolve-dir.ts`, `resolveMemoryDir` | The `autoMemoryDirectory` setting (project local, project, then user settings), else `~/.claude/projects/<slug>/memory`. |
| `knowledge/ingest-memory.ts` | Removed by AISDLC-1886 (RFC-0070). Until then: projects every note of the resolved folder into the knowledge store's `memory` trunk at `scope: protected` (RFC-0053 OQ-6, AISDLC-783). `user` and `feedback` notes get authority `specialist`, the others `inferred`. A note that disappears is marked superseded. `reingestAfterSwap` runs after apply and undo, but only once the trunk holds entries. |
| `ai-sdlc-plugin/commands/memory-dream.md` | The slash command. It passes its arguments to `cli-memory-dream`. |

`docs/operations/memory-dream.md` says "Scheduling is deliberately not automatic", and
AISDLC-729 left automatic scheduling out of scope "until the explicit run has been used
several times". This RFC is that next step.

### The survey (2026-12-15)

**Session memory**, `~/.claude/projects/<slug>/memory/`. Claude Code writes it. It held
5 notes. Each has frontmatter `name`, `description` and `metadata.type`.

**Project memory**, `.claude/memory/` in the repository. It is git-ignored (DEC-0370,
AISDLC-1182). It held 101 files:

- 50 notes, of which 1 has no frontmatter;
- 48 planner handoffs with no frontmatter, written by `cli-hierarchy handoff write`
  (`hierarchy/handoff.ts` names them `project_planner_handoff_YYYY_MM_DD.md`);
- the index `MEMORY.md`, whose 59 lines point to missing files, and which misses 2 notes;
- 39 `[[links]]` to no note;
- some notes carry `metadata.node_type`, `originSessionId` and `modified`. Most bodies
  carry `**Why:**` and `**How to apply:**` paragraphs.

Handoffs are most of the bytes. On 2026-12-15 they were 1,294,094 of the 1,427,080
bytes the dream would read from this folder (about 357,000 input tokens by the dream's
own estimate).

### Four defects found while reading

1. **The two folders are one folder in this checkout.** `.claude/settings.local.json`
   sets `autoMemoryDirectory: .claude/memory`. So `resolveMemoryDir` returns the project
   folder here, and `memory.list` already lists project memory (101 items). Session
   memory, at the harness default path, is not reachable through the app at all.
   Inference: the harness itself did not follow that setting in the planner session,
   because the memory it loaded came from `~/.claude/projects/<slug>/memory/`. OQ-6.
2. **Apply loses files that are not notes.** `applyDream` carries over notes changed
   since the run. Other files are copied once, at run time, by `carryForwardUntouched`.
   The planner appends to `.claude/memory/handoff_ledger_planner.jsonl`. Anything
   appended between a run and its apply is lost when the folders are swapped.
3. **Undo is a toggle.** `undoDream` saves the current folder as the newest version and
   restores the previous newest. A second undo therefore restores the folder the first
   undo removed. Undo also drops any note edited since the apply. OQ-4.
4. **A dream would read every handoff as a note.** `readMemoryFolder` reads every
   top-level `*.md` file except the index. A handoff has no frontmatter, so it counts as
   an invalid note, and its text goes into the model prompt.

### Decisions this RFC must respect

- **RFC-0066 and DEC-0482**: the app's write set is closed. DEC-0482 lists answer a
  decision, `up`, `down`, `restart`, `hold`, `resume`, and two local launches. DEC-0492
  added terminal input. The contract marks each write with `write: true` in
  `control-contract/src/calls.ts`. Every new write here widens that set.
- **RFC-0066 OQ-2 (DEC-0479)**: the control service is optional, and the control loop
  never depends on it. So the nightly dream cannot run inside the service.
- **RFC-0053**: knowledge entries are written through `cli-context`; a correction
  supersedes, never deletes.
- **DEC-0370**: memory notes are private. They are never committed and never pasted into
  logs or PR text. `cli-memory-dream` prints counts and paths only.
- **Billing rule (CLAUDE.md)**: never fall back silently to `ANTHROPIC_API_KEY` billing.
- **Dependency limits**: a cap or throttle against a model limit needs an operator
  decision record (prompt rule `dependency-limit`). OQ-1 is that record (DEC-0790).

## Operator direction (2026-12-15)

### The approved mockup

The mockup lives at
`/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/`.
It is git-ignored. The Memories view is `viewMemories` in `app.js`. The screenshots are
`shots/memories-light.png`, `memories-dark.png`, `memories-1200.png`,
`memories-health.png`, `memories-cleanup-confirm.png`, `memories-handoff.png`,
`memories-archived.png`, `memories-dream.png` and `memories-empty.png`. It shows:

- **A source switch**: Session memory and Project memory, each with its file count, and
  the folder path under the title.
- **Two tabs**: Notes and Nightly dream. The dream tab shows how many items wait for
  review.
- **A health strip**: index lines that point to missing files, notes not in the index,
  links to no note, notes without frontmatter. Each item filters the list. A "Clean up
  N items" button opens one dialog.
- **The Clean up dialog** lists every change: index lines removed, notes added to the
  index, each broken link with a choice ("Point to" a suggested note, or "Unlink, keep
  the text"), and the frontmatter each note would get. It says the changes touch
  `MEMORY.md` and the named notes only, and can be undone right after.
- **A grouped list**: Feedback, Project, Reference, User, No type, then Handoffs, then a
  collapsed Archived group. Each row shows age and size.
- **Note detail**: description, file facts, origin session (a link while the session is
  live, else "session ended"), Why and How to apply as two callouts, the body, links out
  and "Linked from" backlinks. A link to no note says so.
- **Handoff view**: newest first; only the newest is in the index; a button "Archive
  handoffs older than 14 days".
- **Archive and Restore**: Archive moves a note to `archive/`; an archived note shows
  when and by whom, and a Restore button.
- **The Nightly dream tab**: the schedule (a switch and a time), the last 7 runs, and the
  review of the newest run. The review lists lessons (each with type, source sessions,
  "What the session said", and Accept and Reject), a warning that lessons come from
  untrusted text, merges (before and after), and stale notes to archive. Buttons: Apply
  all accepted, Discard, and Undo last dream.

### The defaults the operator approved

These are design, not Open Questions:

1. Archive moves a note to `archive/` in its folder and removes it from the index.
   Handoffs older than 14 days are archived the same way.
2. A lesson left unreviewed is carried into the next run. It is never applied without
   the operator.
3. A new run replaces an earlier run that still waits for review.
4. An empty run appears in the history as "nothing to do".
5. The dream's mechanical pass and the Clean up button share one code path.
6. Note bodies are shown verbatim. The rule that the app shows no CLI commands
   (`desktop-app/src/views/write-views.test.tsx`, "no component shows a CLI command to
   copy") covers the app's own text only.
7. Merges and archives are applied as one batch with the run, and Undo covers them.
   Lessons are accepted or rejected one by one.
8. The dream runs on both folders.
9. The app's write set grows by clean up, archive, restore, dream apply and dream
   discard, and by the dream schedule (on or off, and the time). The schedule is flagged
   below for separate treatment.

## Goals

- The operator sees both memory folders, their health, and every note with its links.
- Each folder can be cleaned and its stale notes archived in one step, and the step can
  be undone.
- A nightly run keeps both folders within the dream's budgets, and proposes lessons from
  the day's sessions for the operator to accept.
- Nothing reaches a live memory folder without the operator: no lesson, merge or archive.
- The CLI keeps every action the app has.

## Non-Goals

- **No note editor.** The app does not edit a note's text and never deletes a note.
- **No change to what Claude Code writes.** The harness and `cli-hierarchy handoff write`
  keep writing as they do.
- **No knowledge write path.** A lesson is a memory note only (OQ-3, RFC-0070).
- **No team or hosted memory.** A shared memory across people is enterprise by the
  operator's boundary rule (RFC-0066, DEC-0487).
- **Not a replacement for the explicit command.** `/ai-sdlc memory-dream` keeps working.

## Proposal

### 1. Two named sources

A memory source is one of two folders, named by code, not by a setting:

- **Session memory**: the harness folder `~/.claude/projects/<slug>/memory/`, with
  `projectSlug` from `resolve-dir.ts`.
- **Project memory**: `<repo>/.claude/memory/`.

Every read and write call takes the source as a parameter. How `autoMemoryDirectory`
fits in is OQ-6.

The read seam returns, per note, what the survey found and the mockup shows: file, name,
description, type, bytes, modified time, whether it is in the index, `originSessionId`
when present, the Why and How to apply paragraphs, links out and backlinks. Handoffs are
a separate kind: a file matching the handoff name pattern in `hierarchy/handoff.ts` is
never treated as a note, so it never counts as missing frontmatter.

Health is computed by the same function the dream's mechanical pass uses
(`runMechanicalPass`), with handoffs left out.

### 2. Clean up

Clean up runs the mechanical half of the dream and applies it at once:

- It builds an output folder with a keep-all plan, as `runDream` does when the model
  call fails. That already removes index lines for missing files, indexes unindexed
  notes and repairs unambiguous links.
- Two fixes are new, both in the mechanical path: unlink a dangling link and keep its
  text, and add frontmatter to a note that has none (name from the file name, type from
  the file name prefix, description from the first sentence). Each broken link takes the
  operator's choice from the dialog.
- It then calls `applyDream`, so it takes the lock, carries over concurrent edits and
  keeps a version. Undo restores the folder as it was.

The nightly dream calls the same function as its first step (default 5).

### 3. Archive and Restore

- **Archive** moves a note to `archive/` in its folder and removes its index line
  (default 1). It appends one line to `archive/archive-log.jsonl`: the file, the time,
  and who (the operator through the app or the CLI, or a named dream run). The mockup's
  "when and by whom" reads that log.
- **Archive handoffs older than 14 days** is the same call with a list. The planner
  reads only the newest dated handoff (`newestPlannerHandoff` in `hierarchy/handoff.ts`),
  so older ones are safe to move.
- **Restore** moves the note back and adds its index line.
- Sessions do not load archived notes: the harness reads the index, and
  `readMemoryFolder` reads top-level files only. `carryForwardUntouched` already keeps
  `archive/` across dreams.
- An archive changes no text, so it needs no version; Restore is its undo.

### 4. The nightly dream

#### Where it runs

One operating-system job per repository, built the way the scheduled restart is built
(`hierarchy/scheduled-restart.ts`, AISDLC-1522): a launchd agent with
`StartCalendarInterval`, an absolute project path, and a printed command on a platform
without launchd. It runs `cli-memory-dream nightly --project-dir <repo>`. It does not run
inside the control service (DEC-0479), the reconcile scheduler, or a model session.

The schedule (on or off, and the time) is stored in a machine-local file under
`controlConfigDir()` (`~/.config/ai-sdlc/`), keyed by project root. It is not stored in a
tracked file such as `.ai-sdlc/pr-lifecycle.yaml`, so the app never edits tracked
configuration. With no schedule set, no job exists. `cli-memory-dream schedule
install|remove|show` manages it, and `doctor` reports a schedule whose job is missing.

#### What one run does, per folder

1. **Mechanical pass**: the Clean up function, with the default choices (repair where
   one note matches, else unlink).
2. **Handoffs**: those older than 14 days go on the archive list (default 1). Handoffs
   are never sent to the model.
3. **Synthesis**: the model pass of `runDream` over notes only. Its `dropped` action
   becomes `archived`, and merged inputs also move to `archive/`, so nothing leaves the
   folder except by an explicit archive.
4. **Lessons**: mining over the day's sessions (OQ-2), plus every lesson carried from
   earlier runs (default 2). The nightly command mines both folders before it synthesises
   either one (OQ-1), so step 4 of both folders runs before step 3 of the first. Each lesson keeps its source sessions and the quoted text it
   came from, as the mockup shows. Lessons are not written into the output folder.
5. **Output**: the output folder, report and meta file, as today, plus a run record in
   `<dir>.dream-runs.jsonl`: id, time, status, counts, model usage.
6. **Nothing to do**: when steps 1 to 4 find nothing, no folder is written, and the run
   record says "nothing to do" (default 4).
7. **Replace**: a run still waiting for review is marked replaced, and its output folder
   is removed. Its unreviewed lessons are carried, so the new run lists them (default 3).

The model call strips `ANTHROPIC_API_KEY` from the child's environment and fails the run
when subscription login is missing. A failed model call leaves the mechanical result, as
`runDream` does today, and the run record says so. The models and the limit of 300,000
tokens a night are set by OQ-1 (DEC-0790).

#### Review, apply, discard, undo

- **Apply** takes the accepted and rejected lesson ids. It writes the accepted lessons
  into the output folder as notes (`metadata.sources: [transcript]`, origin session ids),
  records the rejected ones so they are not proposed again, then calls `applyDream`.
  Merges, archives and accepted lessons land as one batch (default 7). Lessons not
  reviewed stay in the carried list.
- **Apply carries non-note files too.** Before the swap, every top-level file that is not
  a note and changed since the run (for example `handoff_ledger_planner.jsonl`) is copied
  into the output. This fixes defect 2 for the CLI as well.
- **Discard** removes the output folder, records rejections, and leaves the live folder
  alone.
- **Undo** restores the folder as it was before the last apply or Clean up. How it treats
  several applies and later edits is OQ-4.
- Until AISDLC-1886 lands, `reingestAfterSwap` runs after apply and undo as today; after it, nothing is re-ingested.

### 5. Service and app

New read calls in `control-contract/src/calls.ts`, served by `control-service`:
`memory.list` and `memory.show` with a `source` parameter, `memory.health`,
`memory.dreamRuns` and `memory.dreamShow`. Each is bounded and paged like the existing
seams.

New write calls, marked `write: true`, each reaching one pipeline-cli function that the
CLI also exposes:

| Call | Effect |
|---|---|
| `memory.cleanUp` | Clean up one source with the operator's link choices. |
| `memory.archive` | Archive one note, or a list (old handoffs). |
| `memory.restore` | Restore one archived note. |
| `memory.dreamApply` | Apply the pending run with accepted and rejected lesson ids. |
| `memory.dreamDiscard` | Discard the pending run, with rejected lesson ids. |
| `memory.undo` | Undo the last apply or Clean up of one source. |
| `memory.dreamSchedule` | Turn the nightly job on or off and set its time. Separate decision. |

`memory.undo` is not named in default 9. The approved mockup has "Undo last dream" and
an undo after Clean up, and default 7 says Undo covers a run. It is listed so the
decision record names it.

The existing hook rule in `ai-sdlc-plugin/hooks/lib/role-tool-policy.js`
(`controlServiceAccess`) refuses an executor any connection to the service, so it covers
these calls without change.

The app follows the mockup with two differences. It shows the output folder at its real
path (`<dir>.dream-<stamp>`, git-ignored by `.claude/memory.dream-*`) and not the
mockup's `.claude/memory-dream/<id>/`, which no ignore rule covers. And it runs the dream
on both folders (default 8); the mockup shows Session memory as "off for this folder".

## Design Details

### Schema Changes

None to tracked resources. New machine-local files: `archive/archive-log.jsonl` in each
folder, `<dir>.dream-runs.jsonl` and `<dir>.dream-lessons.jsonl` beside each folder, and
the schedule file under `~/.config/ai-sdlc/`. New contract calls as listed above.
`.gitignore` gains `.claude/memory.dream.lock`, which today matches no rule.

### Behavioral Changes

- `applyDream` also carries over changed files that are not notes.
- A dream run reads no handoff file, and archives instead of dropping.
- `readMemoryFolder` callers can tell notes from handoffs.
- `memory.list` and `memory.show` take a source; the default stays the folder they read
  today, so the current app keeps working.

### Migration Path

The read seam and the apply fix land first and change nothing visible. Clean up, Archive
and the nightly command are CLI-first. The job is installed only when the operator sets
a schedule. The app's write calls land after the decision record.

## Decisions needed

Two decision records, each confirmed by the operator, are preconditions. They widen
DEC-0482, which is a loosening, so the planner cannot record them alone.

**1. Memory write calls (amends DEC-0482).** Proposed wording:

> The closed write set of the local control service (DEC-0482, extended by DEC-0492 with
> terminal input) gains six calls for the memory lifecycle of RFC-0069: `memory.cleanUp`,
> `memory.archive`, `memory.restore`, `memory.dreamApply`, `memory.dreamDiscard` and
> `memory.undo`. Each acts on one memory folder of one registered project, Session memory
> or Project memory, and on no other file. Each reaches one pipeline-cli function that
> the CLI also exposes, so the service adds no write the CLI lacks. Each change can be
> reverted: Clean up and dream apply keep a previous version under the dream lock, and an
> archive is reverted by restore. A lesson reaches a memory folder only by the operator's
> accept in `memory.dreamApply`. The existing hook rule that refuses an executor any
> connection to the service covers these calls. The routes go through the security
> reviewer on the implementing PRs. Not included: editing or deleting a note, settings
> edits, task edits. DEC-0482 stands otherwise.

**2. The dream schedule (separate).** It needs its own record because it is the first
app write that installs an operating-system job, and that job spends model usage every
night with no person present. OQ-1 is answered (DEC-0790), so it can now be asked. Proposed wording:

> The control service gains one write call, `memory.dreamSchedule`, which turns the
> nightly memory dream of RFC-0069 on or off for one registered project and sets its
> local time. It writes the project's entry in a machine-local schedule file under the
> user's configuration directory, never a tracked file, and installs or removes that
> project's launchd job, as `cli-memory-dream schedule` does. The models and the limit
> per night are those set under RFC-0069 OQ-1 (DEC-0790). The route goes through the security reviewer on
> the implementing PR.

## Backward Compatibility

Additive. `cli-memory-dream run`, `apply` and `undo` keep their flags. A run now archives
where it dropped before; a reader of the old `dropped` disposition in the JSON report
sees `archived` instead. A project with no schedule gets no job.

## Alternatives Considered

### Alternative 1: Run the dream inside the control service

The service is optional and installed by an explicit command (DEC-0479). A dream that
only runs while it is installed would fail without notice. Rejected.

### Alternative 2: Run the dream from the reconcile scheduler or the planner

The reconcile scheduler runs only while the hierarchy is up. A planner turn spends the
planner's context and the executors' shared usage. The watchdog RFC rejected a model
session as a scheduler for the same reason (RFC-0064 OQ-1). Rejected.

### Alternative 3: Apply the nightly dream automatically

The operator asked that lessons come from sessions. Transcripts are untrusted text
(`transcripts.ts`). An automatic apply would let that text become a note that every later
session loads. Rejected; default 2 says the same.

### Alternative 4: Keep Clean up separate from the dream

Two code paths would drift, and Clean up would lack the lock, the carry-over and undo
that `applyDream` has. Rejected by default 5.

### Alternative 5: Delete instead of archive

The operator asked for archive. Deletion also removes the source a later restore or
recover needs. Rejected.

## Implementation Plan

Phases with candidate task slices. None is filed. Each desktop slice has the acceptance
criterion **"screenshot next to the mockup"**: a screenshot of the built view placed next
to the matching `shots/memories-*.png`.

1. **Read seam.** Two named sources; the note model with handoffs as their own kind;
   Why, How to apply, origin, modified, links and backlinks; `memory.health`. The setting
   is shown and not followed (OQ-6).
2. **Apply fix.** `applyDream` carries over changed non-note files; ignore the lock file.
   Independent; can land first.
3. **Clean up.** Shared mechanical function with the two new fixes and link choices;
   `cli-memory-dream clean`; undo through `undoDream`.
4. **Archive and Restore.** The archive log; the handoff age rule; `cli-memory-dream
   archive|restore`.
5. **Nightly command.** Handoffs excluded from synthesis; `dropped` and merged inputs to
   `archive/`; lessons file with carry and rejections; run records, replace and "nothing
   to do"; apply with lesson ids; discard; the `ANTHROPIC_API_KEY` strip. Mining scope,
   undo and retention follow OQ-2, OQ-4 and OQ-5. From OQ-1: a second model setting for
   mining; both folders mined before synthesis; the limit of 300,000 tokens a night, checked
   before each model call; usage per model in the run record; the estimate counted for a
   failed call. Handoffs must be left out of the model input before the limit is useful.
6. **Schedule job.** The launchd job per repository, the schedule file,
   `cli-memory-dream schedule`, the `doctor` check.
7. **Contract and service, reads.** The new read calls with bounds tests.
8. **Contract and service, writes.** The six write calls. Precondition: decision 1.
   `memory.dreamSchedule` waits on decision 2.
9. **Desktop: Notes.** Source switch, grouped list, note detail with callouts and
   backlinks, handoff view, empty state. Screenshot next to the mockup.
10. **Desktop: health and Clean up.** Health strip, filters, the Clean up dialog, undo
    toast. Screenshot next to the mockup. Wiring the write waits on decision 1.
11. **Desktop: Archive and Restore.** Archive buttons, old handoffs, the Archived group.
    Screenshot next to the mockup. Wiring waits on decision 1.
12. **Desktop: Nightly dream.** Schedule, run history, the review card with lessons,
    merges and archives, Apply all accepted, Discard, Undo last dream. A night whose model
    parts were skipped for the limit is shown as skipped (OQ-1). Screenshot next to the
    mockup. Wiring waits on decisions 1 and 2.
13. **Docs.** Update `docs/operations/memory-dream.md` (it says scheduling is not
    automatic), an operator runbook section and a concept page.

## Assumptions

- launchd runs a `StartCalendarInterval` job missed during sleep when the machine wakes
  (not tested here).
- `claude -p` started by a launchd job finds the operator's subscription login (not
  tested; the scheduled restart runs `cli-hierarchy`, which does not call the model).
- The harness loads `MEMORY.md` and reads other notes on demand, so a note out of the
  index is not loaded (inferred from the harness's behaviour in sessions; not read in
  harness code).
- The `**Why:**` and `**How to apply:**` paragraphs are a convention of the note writer,
  not a schema. The read seam treats them as optional.

## Context

No knowledge entries matched. Queries run on 2026-12-15 with
`node pipeline-cli/bin/cli-context.mjs query`: "memory dream", "agent memory folder",
"memory lifecycle archive", "nightly dream lessons". Each returned no results;
`cli-context list` returned no entries, so the store is empty today. Sources: the planner
session of 2026-12-15 and its survey; the mockup above; RFC-0053, RFC-0064, RFC-0066;
DEC-0370, DEC-0479, DEC-0482, DEC-0492; tasks AISDLC-729, AISDLC-783, AISDLC-1131,
AISDLC-1182, AISDLC-1522, AISDLC-1623.

## Open Questions

### OQ-1: Model, cost and a limit per run for the nightly synthesis

This concerns a dependency limit (subscription usage), so it was the operator's.
Facts (2026-12-15): one day (2026-12-13) left 87 transcript files, about 104 MB, in this project's
transcript folder. Mining reads at most 5 files and 60,000 bytes today. With handoffs
left out, project memory is about 133 KB of notes (about 33,000 tokens by the dream's
estimate of 4 bytes a token). A run makes up to 3 synthesis calls and 1 mining call per
folder, so up to 8 calls a night for two folders. Options: (a) `sonnet` for both passes,
no limit beyond the existing 3 attempts; (b) `sonnet` for synthesis, a smaller model for
mining, and a token limit per run set by the operator, above which the run records the
skip and does only the mechanical pass; (c) the mechanical pass nightly, and the model
pass only when the operator asks; (d) the model pass only when a budget is missed or new
transcripts exist. Recommendation: (b), with the limit chosen by the operator. It keeps
lessons nightly and makes the cost visible in each run record. The counter-case is (c):
it spends nothing unattended.

**Resolution (2026-12-31, operator, class c): `sonnet` for synthesis, the `haiku` alias for mining, and a limit of 300,000 tokens a night (option b).** (DEC-0790)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0790.json`.

- The limit is one total for each project and calendar night, shared by both folders and by every run of that night. It counts input, cache write, cache read and output tokens.
- Handoffs are left out of the model input first. Both folders are mined before either is synthesised, so synthesis retries cannot use up the tokens for lessons.
- Before each model call the run adds its estimate for that call to what it has spent. When the sum would pass the limit it makes no more model calls, keeps the best result it has, and writes the skip and the usage of each model in the run record. A failed call reports no usage, so its estimate is counted.

**Counter-argument:** option (c) spends nothing while nobody is present, but would lose most of the nightly lessons. The limit bounds the spend, though the last call can pass it: the estimate knows neither the output nor the tokens the command line tool adds.
**Check:** run records that show a skip in more than one night of seven falsify the assumption that a normal night fits. A dry run on 2026-12-31, with handoffs still included, estimated about 617,000 input tokens.

### OQ-2: Which sessions count as "the day's sessions", and how lessons are attributed

Facts (2026-12-15): transcripts sit in one folder per project under `~/.claude/projects/`;
this machine has 18 such folders. Sessions that end are copied to `.claude/transcripts/`
by the SessionEnd hook `.claude/hooks/archive-transcript.sh` (read by `hierarchy/transcript-recall.ts`). `parseProposals` keeps no session id. Options:
(a) this project's transcript folder only, files changed in the 24 hours before the run;
(b) every project on the machine, each lesson routed to the project it names;
(c) (a) plus `.claude/transcripts/`. Attribution: the session id from the transcript
file name, shown as the roster name while the session is live, else the short id with
"session ended", as the mockup does. Recommendation: (a). One project's lessons stay in
that project, and the run reads one folder.

**Resolution (2026-12-15, planner, class a): this project's transcript folder only, files changed in the 24 hours before the run, or since the last run when a night was missed. Each lesson carries the session id from the transcript file name (option a).** (DEC-0512)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0512.json`.
**Counter-argument:** also reading `.claude/transcripts/` survives a harness clean-up; it held copies of the same sessions and would propose each lesson twice.
**Check:** the mining cap reads only part of a busy day. The run record counts files read against files in the window; a lasting gap falsifies the coverage.
**Update (2026-12-30):** AISDLC-1904 stopped the second transcript copy, so that folder no longer grows. The answer stands.

### OQ-3: How lessons relate to the knowledge store

Facts (2026-12-15): `ingest-memory.ts` already projects every note of the resolved folder into
the `memory` trunk, but only once that trunk holds entries, and only for one folder. The
`context-capture` command writes `inferred` entries with a confidence band. Options:
(a) a memory note only; the existing ingest makes it an entry where memory ingest is on;
(b) a note and an `inferred` entry written the way `context-capture` writes one;
(c) an entry only, no note. Recommendation: (a). It adds no second write path. Its gap:
lessons in the folder that is not ingested never reach the store, which ties to OQ-6.

**Resolution (2026-12-15, planner, class a): an accepted lesson is a memory note only (option a).** (DEC-0513)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0513.json`.
**Counter-argument:** an `inferred` entry as well would reach `cli-context` at once; the copy would go stale on archive or undo.
**Check:** a lesson that `cli-context query` cannot find after AISDLC-1886 lands falsifies it.
**Update (2026-12-30):** DEC-0513 relied on the memory ingest to carry the note into the store. RFC-0070 replaces that ingest with a read adapter. The choice stands; the mechanism changes.

### OQ-4: How undo works across several applies and manual edits

Facts (2026-12-15): `undoDream` restores the newest version and saves the current folder as a
newer one, so a second undo restores what the first removed. It carries no edits made
since the apply. Options: (a) one level: undo reverts only the last apply or Clean up,
refuses when a later one exists, and carries over notes changed since, as apply does;
(b) a stack: each undo walks one version back and carries over later edits; (c) revert
one change (one merge or one archive) from the run record. Recommendation: (a). It
matches the mockup's single "Undo last dream" and keeps session edits.

**Resolution (2026-12-15, planner, class a): undo reverts only the last apply or Clean up of a folder, refuses when a later one exists, and carries over notes and other files changed since (option a).** (DEC-0514)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0514.json`.
**Counter-argument:** a stack would reach an older apply from the app; the version folders keep it for a manual restore, and a stack multiplies the carry-over cases.
**Check:** a test with a changed `handoff_ledger_planner.jsonl` covers an edit lost on undo.

### OQ-5: Retention of `archive/`, versions and old output folders

Facts (2026-12-15): versions keep at least 3 (`MIN_KEEP`); backups keep 14 copies (`BACKUP_KEEP`);
nothing prunes `archive/` or old report files. Options: (a) keep `archive/` with no
limit, keep 3 versions, remove a discarded or replaced output folder at once, keep
reports and run records 30 days; (b) as (a), but prune archived notes after 180 days;
(c) keep everything and show disk use in the app. Recommendation: (a). Archived notes are
small, and Restore needs them.

**Resolution (2026-12-15, planner, class a): `archive/` has no limit, at least 3 versions are kept as today, a discarded or replaced output folder is removed at once, and reports and run records are kept 30 days (option a).** (DEC-0515)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0515.json`.
**Counter-argument:** an archive without a limit is the growth the dream exists to stop; archived notes are never loaded, cost only disk, and Restore needs them.
**Check:** an `archive/` past tens of MB falsifies it.

### OQ-6: Which folder is Session memory when `autoMemoryDirectory` points into the repository

Facts (2026-12-15): in this checkout `resolveMemoryDir` returns `.claude/memory`, so both
sources would be the same folder. The planner session loaded its memory from the harness
default path. Options: (a) Session memory is always the harness default path and Project
memory always `<repo>/.claude/memory`; the setting is shown but not followed;
(b) Session memory is whatever `resolveMemoryDir` returns, and the app shows one source
when both are the same folder; (c) the app lists every folder it finds and the operator
names them. Recommendation: (a). It matches what the harness was seen to load. Its risk:
a harness that does follow the setting would make the label wrong, so the first task
checks which folder a session loads.

**Resolution (2026-12-15, planner, class a): Session memory is always `~/.claude/projects/<slug>/memory/` and Project memory always `<repo>/.claude/memory/`; `autoMemoryDirectory` is shown and picks neither (option a).** (DEC-0516)
Evidence: `.ai-sdlc/decisions/evidence/DEC-0516.json`.
**Counter-argument:** following `resolveMemoryDir` keeps one answer in code; in this checkout it would label the project folder as session memory and hide the folder sessions load.
**Check:** a session whose harness memory path is `.claude/memory` falsifies it. The read-seam task adds a `doctor` check that compares the two.

## Sign-Off

| Role | Owner | Status | Date |
|---|---|---|---|
| Engineering | | pending | |
| Operator | | pending | |
| Product | | pending | |
| Design | | pending | |

## Revision History

- 2026-12-15: Draft v0.1 from the operator's direction, the approved mockup and its
  nine defaults, and a survey of both memory folders. Six Open Questions, none resolved.
- 2026-12-30: v0.2. Records the answers to OQ-2 to OQ-6 given on 2026-12-15, and follows
  RFC-0070: notes are read in place, not ingested. Filed 15 days late; the survey numbers are
  those of 2026-12-15.
- 2026-12-31: v0.3. Records the operator's answer to OQ-1 (DEC-0790) and carries it into the
  run steps and phases 5 and 12. No Open Question is left; two decision records are still needed.

## References

- `pipeline-cli/src/memory-dream/` (`run.ts`, `mechanical.ts`, `build-output.ts`, `synthesis.ts`, `claude-synthesizer.ts`, `transcripts.ts`, `apply.ts`, `recover.ts`, `backup.ts`, `notes.ts`, `resolve-dir.ts`)
- `pipeline-cli/src/read-seam/memory.ts`, `pipeline-cli/src/cli/memory-dream.ts`, `pipeline-cli/src/knowledge/ingest-memory.ts`
- `pipeline-cli/src/hierarchy/handoff.ts`, `pipeline-cli/src/hierarchy/scheduled-restart.ts`, `pipeline-cli/src/hierarchy/control-registry.ts`, `pipeline-cli/src/hierarchy/write.ts`
- `control-contract/src/calls.ts`, `control-service/src/handlers.ts`, `control-service/src/writes.ts`, `desktop-app/src/views/MemoriesView.tsx`
- `ai-sdlc-plugin/commands/memory-dream.md`, `ai-sdlc-plugin/commands/context-capture.md`, `ai-sdlc-plugin/hooks/lib/role-tool-policy.js`
- `docs/operations/memory-dream.md`
- The mockup: `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/` (git-ignored)
- RFC-0051, RFC-0053, RFC-0064, RFC-0066; DEC-0370, DEC-0479, DEC-0482, DEC-0487, DEC-0492
