---
id: RFC-0066
title: Local control service and desktop app, one graphical control pane over the session hierarchy
status: Signed Off
lifecycle: Signed Off
author: 'Dominique Legault'
created: 2026-12-12
updated: 2026-12-29
targetSpecVersion: v1alpha1
requires: []
assumes: [RFC-0035, RFC-0051, RFC-0053, RFC-0058, RFC-0064]
runtimeEvidence: []
requiresDocs:
  - operator-runbook
  - concept
deferredDocs: false
---

# RFC-0066: Local control service and desktop app, one graphical control pane over the session hierarchy

**Status:** Signed Off, Engineering + Operator (v0.3, 2026-12-13): the operator re-walked all eight Open Questions on 2026-12-13, changed three and confirmed five. Changed by the operator: OQ-1, the shell is Tauri and the first version has no plain-browser client (DEC-0490, overrules DEC-0478); OQ-3, WebSocket RPC with one typed contract (DEC-0491, overrules DEC-0480); OQ-4, an interactive terminal inside the app (DEC-0492, overrules DEC-0481). Confirmed by the operator (DEC-0493): OQ-2, one service per machine as an operating-system job installed by an explicit command (DEC-0479); OQ-5, a closed set of write actions, the CLI's evidence check kept, a hook rule against executor calls (DEC-0482); OQ-6, the terminal UI and `dashboard/` are deleted, each behind its precondition (DEC-0483); OQ-7, the open-source service provides nothing for a relay (DEC-0484); OQ-8, the existing sender stays the only source of operating-system notices (DEC-0485). Three choices made by the operator on 2026-12-12 are recorded under "Operator direction". Open and the operator's (class c): the signing account a signed Tauri build needs.
**Lifecycle:** Signed Off (Engineering + Operator, 2026-12-13; Product and Design pending)
**Author:** Dominique Legault
**Created:** 2026-12-12
**Updated:** 2026-12-28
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
- **RFC-0058** keeps tmux as a window manager only and retires typing into panes as a
  control path. The service originates nothing to a session except through the paths
  RFC-0058 defines; it carries what a person types in the in-app terminal (OQ-4), which is
  a person typing and not a control path.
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
  beyond calling the existing `up`, `down` and `restart`. What a person types in the
  in-app terminal is that person's action, carried by the service (OQ-4).
- **Not the dispatch scheduler.** Tick, sweep and reconcile stay where RFC-0051 and
  RFC-0057 put them.
- **Not a team product.** Shared views, accounts, roles and anything hosted are
  enterprise, by the operator's boundary rule.
- **Not the mobile app or the relay.** They get their own RFC in the enterprise
  repository.
- **Not an editor.** The app itself edits no files; the service changes settings (DEC-0704) and
  extensions (RFC-0073) by the routes those records set. Its Sessions view has a terminal attached
  to a session (OQ-4).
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
| `./hierarchy` | roster, session status, board counts, held PRs, watchdog summary, pane tail of one session | `up`, `down`, `restart`, `hold`, `resume`; terminal input to one session, typed by a person in the app (OQ-4); two local launches that change no state: open a worktree in the editor, open a session in a terminal (OQ-5) |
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
- **API.** One typed contract in one package, served as WebSocket RPC: one connection
  per client carries the calls and the events (OQ-3). It covers the seams above. Every
  list is paged. Every response has a size bound, tested.
- **Events.** Sent on the same connection, each event naming its project and carrying a
  sequence number per project (OQ-3), fed by watching the board directory, the decision
  event log and the orchestrator event files. An event names what changed; the client
  re-reads through the API. Events carry no state of their own and never carry pane text.
- **Writes.** The closed set in the table above. Each write records who made it (the
  local operator) through the same records the CLI writes. The service adds no write
  path that the CLI lacks, with one exception that has no CLI form: the input a person
  types in the in-app terminal (OQ-4).
- **Access.** Loopback only. A client presents a token read from a file only the user
  can read; the desktop app reads that file itself. The first version has no
  plain-browser client, so there is no one-time link and no session cookie (OQ-1, OQ-3).
  The service refuses a connection whose Host header is not its loopback address and one
  that presents no valid token, and a hook rule refuses calls to its write routes from an
  executor session (OQ-5). Nothing listens on another interface in the open-source
  service (OQ-7).
- **Lifecycle.** An operating-system job, one per machine, installed by an explicit
  `cli-hierarchy service install`; `cli-hierarchy up` registers the project with an
  installed service and never installs it (OQ-2).

### 3. The desktop app

A client of the service: it runs no commands of its own, and the only file it reads is the
service's token file. Its shell is Tauri, the system web view with a Rust core, hosting the
web client; the first version cannot be opened in a plain browser (OQ-1).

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
  - *Sessions*: the roster with role, state and health; an interactive terminal
    attached to one session inside the app; a button that opens the session in a
    terminal outside the app (OQ-4).
  - *Worktrees*: each worktree with its task, branch and PR; changed files and a diff;
    a button that opens it in the editor.
  - *Settings*: the project's configuration, read-only in the first version; start,
    stop and restart of the hierarchy.
- **Notices.** In-app notices only (a list and a count of waiting items) from the
  service's events; operating-system notices stay with the existing sender (OQ-8).
- **Drill-down.** From any failed or held item to its verdict, its escalation file, its
  log tail and its session.

### 4. Mobile and relay (later, enterprise)

Out of scope here except for one constraint on the contract: nothing in the API assumes
the client is on the same machine as the files. A client gets everything through calls
and events, so a relay can carry the same contract later. OQ-7.

## Design Details

### Schema Changes

None to existing resources. New: the API contract package, the project registry file and
the desktop app package with its Tauri (Rust) build.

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

Phases, to be turned into tasks:

1. Library seams: export, bound and test the read calls; split `hierarchyStatus`.
2. Contract package and the service with read calls and events over one WebSocket
   connection, for one project (per OQ-3).
3. Several projects; the registry; the `cli-hierarchy service install|remove|status`
   job and its watchdog liveness row (per OQ-2).
4. The desktop app: the web client with read-only views in a Tauri shell; the Rust
   toolchain in CI; an unsigned development build first (per OQ-1).
5. Write actions: the hook rule that refuses executor calls first, then answer a
   decision; start, stop and restart; hold and resume; the two local launches (per OQ-5).
6. The in-app terminal: the service's attachment to a tmux session, terminal input under
   the same hook rule, and the terminal in the Sessions view (per OQ-4).
7. Notices: the hand-off row for a decision that reaches the operator tier, then in-app
   notices (per OQ-8); drill-down.
8. The signed, notarized build per platform. It waits for the operator's signing account
   (class c, see OQ-1).
9. Disposition of the terminal UI and `dashboard/`, each behind its precondition (per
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

**Resolution (2026-12-13, operator; DEC-0490, ledger `.ai-sdlc/decisions/evidence/DEC-0490.json`; overrules DEC-0478):** **Option (b): Tauri.**
The shell of the desktop app is Tauri: the system web view and a Rust core, hosting the web
client. The planner had resolved this as option (c), no native shell (DEC-0478); the
operator overruled it on re-walking the question. Having chosen a native shell over a web
app opened in a browser, the operator's answer also settles that the first version has no
plain-browser client. What follows from it: the repository gains the Rust toolchain in CI
and a Tauri build, which it does not have today; "open in editor" and "open in terminal"
stay calls to the service (OQ-5); operating-system notices stay with the existing sender
(OQ-8). Open and the operator's (class c): a signed, notarized build needs a signing
account, which on macOS is a paid Apple Developer Program membership (99 USD per
membership year). Until it exists the build is unsigned. Not decided: a tray icon, an
update feed, and whether the client's files ship in the app bundle or are served by the
service.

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

**Operator confirmation (2026-12-13, DEC-0493):** the operator re-walked this question and
confirmed option (a) as resolved above.

**Operator amendment (2026-12-28, DEC-0723):** on Linux the installer no longer only prints
the command. Where a systemd user manager answers, `cli-hierarchy service install` installs a
user unit that starts the service at login; where none answers, it prints the command as
before. This replaces the Linux sentence above and leaves the rest of the resolution as it is.
AISDLC-1850 implements it.

### OQ-3: Transport and contract

Open: (a) HTTP with a schema and server-sent events; (b) WebSocket RPC with one typed
contract, as t3code does; (c) the Model Context Protocol, so agents and the app share one
surface. Also open: how the contract is versioned between a service and a client of
different releases.

**Resolution (2026-12-13, operator; DEC-0491, ledger `.ai-sdlc/decisions/evidence/DEC-0491.json`; overrules DEC-0480):** **Option (b): WebSocket RPC with one typed
contract.** One connection per client carries the calls and the events. The planner had
resolved this as option (a), HTTP and JSON with server-sent events (DEC-0480); the operator
overruled it on re-walking the question. What follows from it: the repository gains
WebSocket code and a WebSocket dependency, neither of which it has today. With no
plain-browser client (OQ-1), the one-time link, the session cookie and
`cli-hierarchy service open` of the earlier resolution are dropped: the desktop app reads
the token file and presents the token when it connects. Carried over from the earlier
resolution, because they do not depend on the transport: every event names its project and
carries a sequence number per project, and a client that sees a gap re-reads; the contract
carries a major version, changes within a major version are additive only, a `meta` call
returns the service and contract versions, and a client refuses a service whose major
version it does not know. The service refuses a connection whose Host header is not its
loopback address and one that presents no valid token; these rules go through the security
reviewer on the implementing PRs. Not decided: the schema language of the contract, and the
token's rotation period.

### OQ-4: How far the Sessions view goes

Open: (a) read-only: recent pane text, refreshed, plus "open in terminal"; (b) an
interactive terminal attached to the tmux session inside the app; (c) a structured view
built from session transcripts, not pane text. RFC-0058 forbids typing into a pane as a
control path; (b) would let a person type, which is a different thing but needs stating.

**Resolution (2026-12-13, operator; DEC-0492, ledger `.ai-sdlc/decisions/evidence/DEC-0492.json`; overrules DEC-0481):** **Option (b): an interactive terminal attached
to the tmux session inside the app.** The planner had resolved this as option (a), read-only
(DEC-0481); the operator overruled it on re-walking the question. The Sessions view keeps
the roster with role, state and health, and the button that opens a session in a terminal
outside the app. What follows from it: the service carries what a person types to a
session, so terminal input joins the closed write set of OQ-5 under the same hook rule
that refuses executor calls. RFC-0058 retires typing into panes as a control path; a person
typing in an attached terminal is outside that rule, and the service itself originates no
keys. Terminal output goes only to the client that opened the terminal and is never put in
an event, because a pane can show secrets. The terminal's routes go through the security
reviewer on the implementing PRs. Not decided: how the service attaches to the tmux
session, the terminal component in the client, and a transcript view, which is left to a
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

**Amendment (2026-12-29, RFC-0073 and DEC-0704):** settings edits are now decided. A settings
change, and a change to a project extension, becomes a held draft pull request with a task that
brings the review (DEC-0704). RFC-0073 adds the writes for extensions (DEC-0743 to DEC-0746). They
are refused to every Claude session, not only to an executor. The writes for user files and for
remove and update wait for the security review that RFC-0073 names. The project menu gains
Extensions between Worktrees and Settings.

**Operator confirmation (2026-12-13, DEC-0493):** the operator re-walked this question and
confirmed the resolution above. One write is added by the operator's answer to OQ-4 and not
by this question: terminal input to a session, under the same hook rule.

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

**Operator confirmation (2026-12-13, DEC-0493):** the operator re-walked this question and
confirmed option (a) as resolved above.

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

**Operator confirmation (2026-12-13, DEC-0493):** the operator re-walked this question and
confirmed option (a) as resolved above.

### OQ-8: Notices

Open: (a) the app takes over desktop notices from `osascript` and `notify-send` when it
is running, and the existing path stays as the fallback; (b) both always fire; (c) the
service owns all notices and the watchdog channel calls it. RFC-0064 OQ-3 requires that a
notice about the planner does not depend on the planner; the same holds for the service.

**Resolution (2026-12-12, full rubric, planner under DEC-0468; DEC-0485, ledger `.ai-sdlc/decisions/evidence/DEC-0485.json`):** **Option (b), narrowed.** The existing sender stays the
only source of operating-system notices and never depends on the app or the service. The app
shows its own in-app notices (a list and a count of waiting items) from the service's events and
sends no operating-system notice in the first version. One gap is closed first: a decision
that reaches the operator tier sends no notice today, so a hand-off row is added for it on the
watchdog channel. Not decided: a notice that opens the item, and notices on a phone
(enterprise).

**Operator confirmation (2026-12-13, DEC-0493):** the operator re-walked this question and
confirmed option (b) as resolved above.

## Sign-Off

| Role | Owner | Status | Date |
|---|---|---|---|
| Engineering | Dominique Legault | ✅ Signed (eight OQs resolved through the full rubric, each with a passing evidence ledger; the service reads through the existing library functions and writes only through a closed set of actions) | 2026-12-13 |
| Operator | Dominique Legault | ✅ Signed (the operator re-walked all eight questions, changed three and confirmed five, DEC-0490 to DEC-0493; the signing account for a signed Tauri build stays open with the operator) | 2026-12-13 |
| Product | | pending | |
| Design | | pending | |

## Revision History

- 2026-12-12: Draft v0.1 from the operator's direction and two read-only investigations.
  Operator direction recorded: build our own, desktop app open source, relay enterprise.
- 2026-12-12: v0.2, Ready for Review. All eight Open Questions resolved by the planner
  through the decision rubric under DEC-0468 (DEC-0478 to DEC-0485), each with a passing
  evidence ledger; the Proposal and the Implementation Plan are brought in line with them.
  The three items of operator direction are recorded as DEC-0486, DEC-0488 and DEC-0487. Not signed off.
- 2026-12-13: v0.3. The operator had not answered the Open Questions and re-walked all
  eight. Changed by the operator: OQ-1 to Tauri with no plain-browser client (DEC-0490,
  overrules DEC-0478), OQ-3 to WebSocket RPC (DEC-0491, overrules DEC-0480), OQ-4 to an
  in-app terminal (DEC-0492, overrules DEC-0481). Confirmed by the operator: OQ-2, OQ-5,
  OQ-6, OQ-7 and OQ-8 (DEC-0493). The Proposal, the Non-Goals and the Implementation Plan
  are brought in line: a Tauri shell, access by the token file with no one-time link or
  cookie, terminal input added to the closed write set, the Rust toolchain in CI and a
  signed build that waits for the operator's signing account. Not signed off.
- 2026-12-13: Signed Off (Engineering + Operator) on the operator's instruction, before the
  implementation tasks are filed. No change to the design. Product and Design pending.
- 2026-12-28: Amended on the operator's instruction: OQ-2, the control service starts at login
  on Linux through a systemd user unit, and the printed command stays as the fallback
  (DEC-0723). No other change.

## References

- `dashboard/`, `pipeline-cli/src/tui/`, `vscode-hierarchy/`
- `pipeline-cli/src/hierarchy/status.ts`, `pipeline-cli/src/hierarchy/roster.ts`, `pipeline-cli/src/hierarchy/tmux.ts`
- `pipeline-cli/src/decisions/projection.ts`, `pipeline-cli/src/knowledge/retrieval/service.ts`
- `docs/concepts/operator-tui.md`, `docs/operations/cli-hierarchy.md`
- RFC-0013, RFC-0023, RFC-0035, RFC-0051, RFC-0053, RFC-0054, RFC-0056, RFC-0057 (reserved), RFC-0058, RFC-0060, RFC-0063, RFC-0064
- `https://github.com/pingdotgg/t3code` at commit `488cd1a` (MIT)
