---
id: RFC-0066
title: Local control service and desktop app, one graphical control pane over the session hierarchy
status: Ready for Review
lifecycle: Ready for Review
author: 'Dominique Legault'
created: 2026-12-12
updated: 2026-12-12
targetSpecVersion: v1alpha1
requires: []
assumes: [RFC-0035, RFC-0051, RFC-0053, RFC-0058, RFC-0064]
runtimeEvidence: []
requiresDocs:
  - operator-runbook
  - concept
deferredDocs: true
deferredDocsDeadline: 2027-03-31
---

# RFC-0066: Local control service and desktop app, one graphical control pane over the session hierarchy

**Status:** Ready for Review (v0.2, 2026-12-12): all eight Open Questions resolved by the planner through the decision rubric under DEC-0468 (DEC-0478 to DEC-0485), each with a passing evidence ledger. OQ-1: no native shell in the first version, the service serves an installable web app on loopback. OQ-2: one service per machine as an operating-system job installed by an explicit command. OQ-3: HTTP and JSON under `/v1/`, zod schemas with generated JSON Schema, one server-sent-events stream per client, a one-time link for a browser session. OQ-4: a read-only Sessions view with "open in terminal". OQ-5: a closed set of write actions, the CLI's evidence check kept, a hook rule against executor calls. OQ-6: the terminal UI and `dashboard/` are deleted, each behind its precondition. OQ-7: the open-source service provides nothing for a relay. OQ-8: the existing sender stays the only source of operating-system notices. Three choices made by the operator on 2026-12-12 are recorded under "Operator direction". Not signed off.
**Lifecycle:** Ready for Review
**Author:** Dominique Legault
**Created:** 2026-12-12
**Updated:** 2026-12-12
**Target Spec Version:** v1alpha1

> Draft from the operator's direction of 2026-12-12, given in the planner session: a
> desktop app, with a partner mobile app later, as the control pane of ai-sdlc. It lists
> several projects; each project has a left-hand menu of Decisions, RFCs and features,
> Issues, Knowledge, Memories, Sessions (the tmux sessions), a view of each worktree with
> its diff and a way to open it in VS Code, and Settings. It notifies the operator when a
> decision needs a person and lets the operator drill down when something has to be
> debugged. The operator named `pingdotgg/t3code` as inspiration. The facts below come
> from two read-only investigations on 2026-12-12 (one of `t3code` at commit `488cd1a`,
> one of `main` at `e2837b01d`); inferences are marked.

## Summary

Every item the operator asked for already has data behind it: a CLI, a library function or
files on disk. What does not exist is anything that serves that data to a graphical
client. The repository has no local service and no live event stream. Its two existing
operator surfaces are both dead ends: `dashboard/` reads a database whose tables are
empty, and the terminal UI of RFC-0023 was retired on 2026-10-13 with the note "a web
dashboard RFC follows". No such RFC was written. This is that RFC.

It proposes three things, in this order:

1. **Library seams.** The hierarchy, knowledge, backlog and worktree functions a client
   needs are exported from `@ai-sdlc/pipeline-cli` as read-only calls with bounded
   results, and the few write calls go through the same checks as the CLI.
2. **A local control service.** One process per machine that serves those seams for every
   registered project through a typed API, with an event stream for changes.
3. **A desktop app.** A thin client of the service: a project list, then one menu per
   project. It shows state, raises a notice when a decision waits for a person, and
   performs a small closed set of write actions.

A mobile app and the relay it needs are a later phase and belong to the enterprise
repository; this RFC only keeps the service's contract fit for them.

## Motivation

### What exists today

| Surface | State on `main` (2026-12-12) |
|---|---|
| `dashboard/` (Next.js 16) | Reads `.ai-sdlc/state.db` through raw SQL. The tables `pipeline_runs`, `cost_ledger`, `autonomy_ledger`, `autonomy_events` and `hotspots` hold 0 rows and the file was last written on 2026-10-31. No auth, no CLI command starts it, last change that was not a dependency bump on 2026-10-11 (AISDLC-813). It has no sessions, decisions, tasks or controls. |
| Terminal UI (`cli-tui`, RFC-0023) | Retired by operator decision on 2026-10-13 (AISDLC-891; `docs/concepts/operator-tui.md`). Runs only with `AI_SDLC_TUI` set and is unsupported. |
| `vscode-hierarchy` | A VS Code extension that watches the roster file and opens one terminal per session running `cli-hierarchy attach`. |
| Notices | Desktop notices through `osascript` or `notify-send`, and an optional chat webhook (RFC-0064 OQ-3, AISDLC-1528). |
| Listeners | The GitHub webhook receiver on `127.0.0.1:8765` (RFC-0054) and the sandbox inference proxy. Neither serves state to a client. |
| Event streams | Files only: `artifacts/_orchestrator/events-YYYY-MM-DD.jsonl`, `<board>/board-events.jsonl`, `<board>/watchdog.jsonl`. No SSE or WebSocket anywhere. |

### What the data sources look like to a client

| Menu item | Source today | Gap for a client |
|---|---|---|
| Decisions | `@ai-sdlc/pipeline-cli/decisions` (`listDecisions`, `appendDecisionEvent`); `cli-decisions list/show/answer` | Exported. `list --all` is unbounded (850 event files). `answer` enforces `--by`, `--rationale` and a passing evidence ledger; the retired terminal UI wrote `operator-answered` events directly and skipped all three. |
| RFCs and features | `spec/rfcs/*.md` with frontmatter; the registry in `spec/rfcs/README.md` | Files only; no reader function. |
| Issues | `backlog/tasks/` (16 files), `backlog/completed/` (1,671 files, 11 MB) | No task list in JSON. The only reader (`tui/sources/backlog-walker.ts`) is internal to the retired terminal UI. |
| Knowledge | `cli-context query/related/graph`; `knowledge/retrieval/service.ts` | The retrieval functions are not exported. `graph` is unbounded. |
| Memories | `.claude/memory/*.md` (99 files), resolved by `@ai-sdlc/pipeline-cli/memory-dir` | Readers exist; no list call. |
| Sessions | `<board>/hierarchy.json`; `hierarchyStatus`; `tmux capture-pane` helpers in `hierarchy/tmux.ts` | `hierarchyStatus` is not exported, can rewrite the roster as a side effect and calls `tmux` and `gh`. |
| Worktrees | `.worktrees/<task-id>`; `sessions/*.session.json` | No list call, no diff helper, no "open in editor" helper. |
| Settings | `.ai-sdlc/*.yaml`, `<board>/config.json` | The terminal UI's config browser is the only reader. |
| Start and stop | `hierarchyUp`, `hierarchyDown`, `hierarchyRestart` | Not exported; reachable only through the CLI. |

### The failures a service would have prevented

Two defects found on 2026-12-12 came from components reading state through a CLI's
standard output or inheriting a caller's environment:

- `cli-hierarchy status --json` was 2.1 MB and was cut at 64 KB when piped, because the
  bin calls `process.exit` straight after the write. The dispatch module parsed it, failed
  and refused every planner request (AISDLC-1550).
- The watchdog's launchd job has no working directory, so its restart relaunched the
  dispatch session in `/` and then restarted it again on every pass (AISDLC-1552).

Both are fixed by their own tasks. They are named here because they show the cost of the
current shape: every consumer shells out, parses text and owns its own error handling. A
typed call with a bounded result has neither failure.

### Why not build on t3code

`pingdotgg/t3code` (MIT, v0.1.16) is a control plane for coding agents with the shape
proposed here: a headless local server that owns agent processes, terminals, Git and
state, and thin desktop, web and mobile clients over a typed WebSocket contract. It has
projects, a worktree per thread, turn diffs, terminals, "open in editor", approval
requests and notifications.

It was not chosen as a base, for four reasons established by the investigation:

1. **It launches the agents itself** (Claude through the agent SDK, Codex through its app
   server). The session hierarchy launches Claude Code sessions in tmux and drives them
   through the Mods API (RFC-0058). t3code cannot see or attach to those sessions, so
   adopting it means either rewriting how sessions are launched or running two session
   systems.
2. **It has no extension point for the interface.** A new menu section is a change to its
   web app. Upstream closes feature, plugin, extension and new-connection pull requests
   without review (`CONTRIBUTING.md`), so every change stays in a fork.
3. **The fork is large and moves fast**: about 420,000 lines each in the server and the
   web app, about 8,000 commits in the 30 days before the investigation, and a recent
   rewrite of the core that changed the database without migrating all of it.
4. **Its mobile path depends on its vendor's services** (identity, relay, push). A fork
   supplies its own in any case.

What is taken from it is design, not code: a headless service with thin clients, one
typed contract shared by every client, scoped sessions issued by pairing for remote
clients, and a relay that brokers a connection but is not in the data path.

### Decisions this RFC must respect

- **RFC-0013** places a web dashboard in the paid tier (its tier table) and the terminal
  dashboard in the free tier. **RFC-0060** (Draft) places "the observability dashboard" in
  enterprise. The operator's direction below places the desktop app in open source; OQ-6
  covers how those two texts are brought in line.
- **RFC-0054** rejected "a hosted control plane (a Cloudflare Worker or similar)" for PR
  events. A mobile relay is a hosted component of a different kind; OQ-7 covers it.
- **RFC-0056 OQ-5** defers turning dispatch into a deterministic scheduler to **RFC-0057**
  (reserved, no file). The service of this RFC does not run the dispatch loop; OQ-2
  covers the relation.
- **RFC-0058** keeps tmux as a window manager only and forbids typing into panes. The
  service sends nothing to a session except through the paths RFC-0058 defines.
- **RFC-0064** keeps the watchdog outside every component it watches. The service is one
  more component to watch, not a host for the watchdog.
- **RFC-0035**: a decision is answered only through the Decision Catalog's checks.
- **RFC-0063** and **RFC-0033** list "a dashboard product" as a non-goal of their own
  scope; they do not forbid one.

## Operator direction (2026-12-12)

These were answered by the operator in the planner session and are inputs to this RFC,
not Open Questions. They are recorded in the Decision Catalog as DEC-0486 (item 1),
DEC-0488 (item 2) and DEC-0487 (item 3).

1. **Build our own service and client; do not fork t3code.**
2. **The desktop app is open source.** It lives in this repository.
3. **The mobile relay is enterprise.** The rule the operator gave for the boundary: a
   feature is enterprise when it is **collaborative across a team**, or when it needs
   **server-side resources that cost money**. A single operator's local app is neither; a
   hosted relay is the second.

## Goals

- One place where an operator sees, for every project on the machine, what waits for a
  person, what is running and what failed.
- Every view the operator listed: Decisions, RFCs and features, Issues, Knowledge,
  Memories, Sessions, Worktrees (with diff and "open in editor") and Settings.
- A notice when a decision or an escalation waits for a person, and a direct path from the
  notice to the item.
- Starting, stopping and restarting a project's hierarchy without a terminal.
- A contract that later clients (a mobile app through a relay, the VS Code extension, the
  dispatch module itself) can use without a second API.
- No new place where state lives. The board, the catalog and the repository stay the
  source of truth; the service holds none of its own.

## Non-Goals

- **Not an agent runner.** The service does not launch, prompt or drive agent sessions
  beyond calling the existing `up`, `down` and `restart`.
- **Not the dispatch scheduler.** Tick, sweep and reconcile stay where RFC-0051 and
  RFC-0057 put them.
- **Not a team product.** Shared views, accounts, roles and anything hosted are
  enterprise, by the operator's boundary rule.
- **Not the mobile app or the relay.** They get their own RFC in the enterprise
  repository.
- **Not an editor or a terminal emulator** in the first version (OQ-4).
- **Not a replacement for the CLI.** Every call the service makes stays available as a
  command.

## Proposal

### 1. Library seams

`@ai-sdlc/pipeline-cli` exports, under new subpaths, the calls the service needs. Each
read call is free of side effects, takes a project root or board directory explicitly
(never the caller's working directory), and returns a bounded result: a page of items
with a cursor and a total, never an unbounded list.

| Subpath | Read calls | Write calls |
|---|---|---|
| `./hierarchy` | roster, session status, board counts, held PRs, watchdog summary, pane tail of one session | `up`, `down`, `restart`, `hold`, `resume`; two local launches that change no state: open a worktree in the editor, open a session in a terminal (OQ-5) |
| `./decisions` (exists) | list (paged), show | `answer`, through the same validation as `cli-decisions answer` |
| `./knowledge` | query, related, graph (bounded by depth and node count) | none |
| `./backlog` | task list (paged, by state), task show | none |
| `./worktrees` | list with branch, task and PR; diff summary; file diff | none |
| `./rfcs` | registry list, RFC show | none |
| `./memory` | list, show | none |

`hierarchyStatus` is split: a read that never writes the roster and never calls `gh`
(it reads the caches the scheduler already keeps), and the repair it performs today,
which stays a CLI action. The CLIs are rewritten as callers of the same seams, so there
is one implementation and one set of bounds.

### 2. The local control service

One process serves every project registered on the machine.

- **Projects.** A project is registered by its repository root. The registry is a file
  in the user's configuration directory. Registering is explicit; the service never
  scans the disk.
- **API.** A typed contract in one package, written as zod schemas with JSON Schema
  generated from them, served as HTTP and JSON under `/v1/` (OQ-3), covering the seams
  above. Every list is paged. Every response has a size bound, tested.
- **Events.** One server-sent-events stream per client, each event naming its project
  and carrying a sequence number per project (OQ-3), fed by watching the board directory, the decision
  event log and the orchestrator event files. An event names what changed; the client
  re-reads through the API. The stream carries no state of its own.
- **Writes.** The closed set in the table above. Each write records who made it (the
  local operator) through the same records the CLI writes. The service adds no write
  path that the CLI lacks.
- **Access.** Loopback only. A client presents a token read from a file only the user
  can read; a browser, which cannot read a file, gets a session cookie through a one-time
  link printed by `cli-hierarchy service open` (OQ-3). The service refuses a request whose
  Host header is not its loopback address and a write whose Origin is not its own, and a
  hook rule refuses calls to its write routes from an executor session (OQ-5). Nothing
  listens on another interface in the open-source service (OQ-7).
- **Lifecycle.** An operating-system job, one per machine, installed by an explicit
  `cli-hierarchy service install`; `cli-hierarchy up` registers the project with an
  installed service and never installs it (OQ-2).

### 3. The desktop app

A client of the service and nothing else: it reads no files and runs no commands of its
own. In the first version it is a web app that the service serves on loopback, opened in a
browser or installed from the browser; it has no native shell (OQ-1).

- **Project list** with, per project, the count of items waiting for a person, sessions
  running, and failures.
- **Per project, a left-hand menu:**
  - *Decisions*: open decisions first, each with its options and evidence; answering
    asks for the rationale the catalog requires.
  - *RFCs and features*: the registry with lifecycle and open-question counts; the RFC
    text.
  - *Issues*: backlog tasks by state, and the board (queued, in flight, held, failed).
  - *Knowledge*: search, an entry, its related entries.
  - *Memories*: the memory files, read-only.
  - *Sessions*: the roster with role, state and health; the recent pane text of one
    session; a button that opens the session in a terminal (OQ-4).
  - *Worktrees*: each worktree with its task, branch and PR; changed files and a diff;
    a button that opens it in the editor.
  - *Settings*: the project's configuration, read-only in the first version; start,
    stop and restart of the hierarchy.
- **Notices.** In-app notices only (a list and a count of waiting items) from the event
  stream; operating-system notices stay with the existing sender (OQ-8).
- **Drill-down.** From any failed or held item to its verdict, its escalation file, its
  log tail and its session.

### 4. Mobile and relay (later, enterprise)

Out of scope here except for one constraint on the contract: nothing in the API assumes
the client is on the same machine as the files. A client gets everything through calls
and events, so a relay can carry the same contract later. OQ-7.

## Design Details

### Schema Changes

None to existing resources. New: the API contract package and the project registry file.

### Behavioral Changes

- The CLIs become callers of the exported seams. Output of `cli-hierarchy status --json`
  changes only as AISDLC-1550 already specifies.
- `dashboard/` and the terminal UI: OQ-6.

### Migration Path

The seams land first and change no behaviour. The service and the app are additive and
opt-in. Nothing is removed until OQ-6 is resolved.

## Backward Compatibility

Additive. A project that never starts the service is unaffected.

## Alternatives Considered

### Alternative 1: Fork t3code

Rejected by the operator (see "Why not build on t3code").

### Alternative 2: Integrate with a stock t3code through its MCP surface

t3code exposes turn and approval events and a thread CLI to outside tools. This needs no
fork, but it adds no menu sections, and it still does not see the hierarchy's sessions.
It would show t3code's threads beside ours, not ours.

### Alternative 3: Revive `dashboard/` as it is

It reads a database nothing writes, and its pages (cost, autonomy, codebase, audit) are
not the views the operator asked for. Its fate is OQ-6; reviving it unchanged solves
nothing.

### Alternative 4: A client that shells out to the CLIs, with no service

Each client would parse CLI output and own its error handling, which is the shape that
produced AISDLC-1550. It also gives a mobile client nothing to connect to.

### Alternative 5: Extend the VS Code extension

It reaches only operators who use VS Code, cannot notify when the editor is closed, and
has no path to mobile.

## Implementation Plan

Phases, to be turned into tasks after the Open Questions are resolved:

1. Library seams: export, bound and test the read calls; split `hierarchyStatus`.
2. Contract package and the service with read calls and the event stream, for one project.
3. Several projects; the registry; the `cli-hierarchy service install|remove|status`
   job and its watchdog liveness row (per OQ-2).
4. The web app with read-only views, served by the service (per OQ-1).
5. Write actions: the hook rule that refuses executor calls first, then answer a
   decision; start, stop and restart; hold and resume; the two local launches (per OQ-5).
6. Notices: the hand-off row for a decision that reaches the operator tier, then in-app
   notices (per OQ-8); drill-down.
7. Disposition of the terminal UI and `dashboard/`, each behind its precondition (per
   OQ-6); operator runbook and concept page; `doctor` check.

## Assumptions

- The retrieval functions in `knowledge/retrieval/service.ts` can be exported without
  changing the store seam of RFC-0053 (inferred from reading the module; not tested).
- A read of session status can be served from the roster file and the scheduler's caches
  without calling `gh` (inferred; the split in phase 1 settles it).
- The Claude Code harness keeps listing sessions in its registry and keeps the socket
  path the hierarchy uses today (RFC-0058); the service depends on neither directly.

## Context

No knowledge entries matched (`cli-context query "desktop app control pane dashboard"`,
`"local service API event stream"`, `"open source enterprise boundary"`, 2026-12-12).
Sources: the planner session of 2026-12-12 and its two read-only investigations; RFC-0013,
RFC-0023, RFC-0054, RFC-0056, RFC-0058, RFC-0060, RFC-0064; tasks AISDLC-891,
AISDLC-1528, AISDLC-1550, AISDLC-1552.

## Open Questions

### OQ-1: The shell of the desktop app

Open: (a) Electron; (b) Tauri; (c) no shell: the service serves a web app and the
operator opens it in a browser or installs it as a web app, with a small native helper
only for notices and "open in editor". Bears on signing, auto-update, bundle size, and how
much of the client a mobile app can reuse.

**Resolution (2026-12-12, full rubric, planner under DEC-0468; DEC-0478, ledger `.ai-sdlc/decisions/evidence/DEC-0478.json`):** **Option (c), narrowed: no native shell in the
first version.** The local control service serves the web app on loopback; the operator opens
it in a browser or installs it from the browser as a web app. Browsers treat
`http://127.0.0.1` as a secure context, so it installs without a certificate. No native
helper is needed: "open in editor" and "open in terminal" are calls to the service (OQ-5)
and notices stay with the existing sender (OQ-8). The first version has no tray icon, no
auto-update of its own and no signed installer; it is updated with `@ai-sdlc/pipeline-cli`.
Electron and Tauri both wrap a web app, so the client built here is the one a later shell
would host. Not decided: a native shell later and the signing account it needs, which is the
operator's (class c).

### OQ-2: Where the service runs and who starts it

Open: (a) one service per machine as an operating-system job, installed by
`cli-hierarchy up` and watched by the RFC-0064 watchdog; (b) one per project, started and
stopped with that project's hierarchy; (c) started by the desktop app and stopped when it
closes. Also open: its relation to the scheduler reserved as RFC-0057, and whether the
dispatch module should read through the service instead of the CLI.

**Resolution (2026-12-12, full rubric, planner under DEC-0468; DEC-0479, ledger `.ai-sdlc/decisions/evidence/DEC-0479.json`):** **Option (a), narrowed: one service per machine, an
operating-system job installed by an explicit command.** `cli-hierarchy up` does not install
it; when the job is installed, `up` registers the project with it, and `down` leaves both the
job and the registration alone. This keeps the service additive and opt-in. The service runs
no tick, sweep or reconcile, and the dispatch module keeps calling the library seams directly,
so the control loop never depends on an optional process. The job sets a working directory
(the user's home directory) and never uses it to find a project. The watchdog gets a liveness
row for the service. On Linux the installer prints the command to schedule, as the existing
installers do. Not decided: the scheduler reserved as RFC-0057, and whether a later version
lets dispatch read through the service.

### OQ-3: Transport and contract

Open: (a) HTTP with a schema and server-sent events; (b) WebSocket RPC with one typed
contract, as t3code does; (c) the Model Context Protocol, so agents and the app share one
surface. Also open: how the contract is versioned between a service and a client of
different releases.

**Resolution (2026-12-12, full rubric, planner under DEC-0468; DEC-0480, ledger `.ai-sdlc/decisions/evidence/DEC-0480.json`):** **Option (a): HTTP with JSON bodies under a versioned
path (`/v1/`), the contract written once as zod schemas with JSON Schema generated from them,
and server-sent events for change notices.** Two refinements over the text above. The stream
is one per client, each event naming its project, because browsers limit server-sent-event
connections to 6 per browser and domain when not over HTTP/2. A browser cannot read the token
file, so `cli-hierarchy service open` prints a link carrying a one-time code, which the
service exchanges for an HttpOnly, SameSite=Strict session cookie; the service refuses a
request whose Host header is not its loopback address and a write whose Origin is not its
own. Versioning: the path carries the major version, changes within `/v1/` are additive
only, and `GET /v1/meta` returns the service and contract versions; a client refuses a
service whose major version it does not know. Every event carries a sequence number per
project, and a client that sees a gap re-reads. The Host, Origin and cookie rules go through
the security reviewer on the implementing PRs. Not decided: the token's rotation period, and
any transport for an interactive terminal.

### OQ-4: How far the Sessions view goes

Open: (a) read-only: recent pane text, refreshed, plus "open in terminal"; (b) an
interactive terminal attached to the tmux session inside the app; (c) a structured view
built from session transcripts, not pane text. RFC-0058 forbids typing into a pane as a
control path; (b) would let a person type, which is a different thing but needs stating.

**Resolution (2026-12-12, full rubric, planner under DEC-0468; DEC-0481, ledger `.ai-sdlc/decisions/evidence/DEC-0481.json`):** **Option (a): read-only.** The view shows the roster
with role, state and health, and the recent pane text of one session, refreshed on request
and on a session event. A button opens that session in a terminal by running
`cli-hierarchy attach <name>` there. The service sends no keys to any pane, so RFC-0058's
rule is untouched. Not decided: an in-app terminal and a transcript view, both left to a
later version.

### OQ-5: The write actions of the first version

Open: the closed set. Proposed: answer a decision; `up`, `down`, `restart`; `hold` and
`resume`. Candidates left out: sending a PR back for another round, editing settings,
creating or editing a task, closing or merging anything. Also open: whether an answer
given in the app needs the evidence ledger exactly as the CLI does, or whether the app
shows the ledger and requires only the rationale.

**Resolution (2026-12-12, full rubric, planner under DEC-0468; DEC-0482, ledger `.ai-sdlc/decisions/evidence/DEC-0482.json`):** **The proposed set, with the CLI's evidence check
kept.** The closed set is: answer a decision; `up`, `down` and `restart` of a project's
hierarchy; `hold` and `resume`; and two local launches that change no state (open a worktree
in the editor, open a session in a terminal). An answer goes through the same function as
`cli-decisions answer`, so it needs a passing evidence ledger and a rationale exactly as the
CLI does; the app shows the ledger. Before the answer call ships, a hook rule refuses calls to
the service's write routes from an executor session. The write routes and the hook rule go
through the security reviewer on the implementing PRs. Not decided: PR re-entry, settings
edits and task edits from the app.

### OQ-6: `dashboard/`, the terminal UI and the tier texts

Open: (a) delete `dashboard/` and the terminal UI once the app has the views that matter;
(b) keep `dashboard/` as the enterprise analytics surface and move it to the enterprise
repository; (c) fold its pages into the app. Also open: the amendment to the tier table
of RFC-0013 and the tier boundary of RFC-0060 that the operator's boundary rule implies.

**Resolution (2026-12-12, full rubric, planner under DEC-0468; DEC-0483, ledger `.ai-sdlc/decisions/evidence/DEC-0483.json`):** **Option (a), in two gated steps.** The terminal UI is
deleted once its analytics modules that other code imports have been moved out of
`pipeline-cli/src/tui/`. `dashboard/` is deleted once the app has the views this RFC lists
and the enterprise repository has recorded what it does with its
`@ai-sdlc-enterprise/dashboard` package, which `dashboard/` hosts. RFC-0013 and RFC-0060 each
get a pointer stating the operator's boundary rule; no tier row is rewritten here. Not
decided, and the operator's: where the enterprise analytics pages live, and any change to a
tier row or a price.

### OQ-7: What the open-source service provides for a relay

Open: (a) nothing; the enterprise package adds remote access entirely; (b) a pairing and
scoped-session mechanism in the open-source service, disabled by default, that any relay
or tunnel can use; (c) remote access over a network the operator already has (a private
network or SSH), documented, with no relay. The hosted relay itself is enterprise by
operator direction and involves accounts and cost, so its design is the operator's.

**Resolution (2026-12-12, full rubric, planner under DEC-0468; DEC-0484, ledger `.ai-sdlc/decisions/evidence/DEC-0484.json`):** **Option (a): nothing.** The open-source service has no
pairing, no scoped remote sessions and no listener beyond loopback. A relay is a local client
of the same API: an enterprise process on the machine that holds the local token and carries
the contract outward, so it needs no extension point. Not decided here: the relay, pairing,
accounts, push delivery and the mobile app.

### OQ-8: Notices

Open: (a) the app takes over desktop notices from `osascript` and `notify-send` when it
is running, and the existing path stays as the fallback; (b) both always fire; (c) the
service owns all notices and the watchdog channel calls it. RFC-0064 OQ-3 requires that a
notice about the planner does not depend on the planner; the same holds for the service.

**Resolution (2026-12-12, full rubric, planner under DEC-0468; DEC-0485, ledger `.ai-sdlc/decisions/evidence/DEC-0485.json`):** **Option (b), narrowed.** The existing sender stays the
only source of operating-system notices and never depends on the app or the service. The app
shows its own in-app notices (a list and a count of waiting items) from the event stream and
sends no operating-system notice in the first version. One gap is closed first: a decision
that reaches the operator tier sends no notice today, so a hand-off row is added for it on the
watchdog channel. Not decided: a notice that opens the item, and notices on a phone
(enterprise).

## Sign-Off

| Role | Owner | Status | Date |
|---|---|---|---|
| Engineering | | pending | |
| Operator | | pending | |
| Product | | pending | |
| Design | | pending | |

## Revision History

- 2026-12-12: Draft v0.1 from the operator's direction and two read-only investigations.
  Operator direction recorded: build our own, desktop app open source, relay enterprise.
- 2026-12-12: v0.2, Ready for Review. All eight Open Questions resolved by the planner
  through the decision rubric under DEC-0468 (DEC-0478 to DEC-0485), each with a passing
  evidence ledger; the Proposal and the Implementation Plan are brought in line with them.
  The three items of operator direction are recorded as DEC-0486, DEC-0488 and DEC-0487. Not signed off.

## References

- `dashboard/`, `pipeline-cli/src/tui/`, `vscode-hierarchy/`
- `pipeline-cli/src/hierarchy/status.ts`, `pipeline-cli/src/hierarchy/roster.ts`, `pipeline-cli/src/hierarchy/tmux.ts`
- `pipeline-cli/src/decisions/projection.ts`, `pipeline-cli/src/knowledge/retrieval/service.ts`
- `docs/concepts/operator-tui.md`, `docs/operations/cli-hierarchy.md`
- RFC-0013, RFC-0023, RFC-0035, RFC-0051, RFC-0053, RFC-0054, RFC-0056, RFC-0057 (reserved), RFC-0058, RFC-0060, RFC-0063, RFC-0064
- `https://github.com/pingdotgg/t3code` at commit `488cd1a` (MIT)
