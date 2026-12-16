# @ai-sdlc/control-service

The local control service of RFC-0066, first version: a Node process that serves the read calls of
`@ai-sdlc/pipeline-cli` (`./hierarchy`, `./decisions-read`, `./knowledge`, `./backlog`,
`./worktrees`, `./rfcs`, `./memory`) and change events for **one project**, over one WebSocket
connection per client. The contract is in `@ai-sdlc/control-contract`. The package is private until
AISDLC-1574. Besides the reads it serves the closed set of write calls of the contract (answer a decision; `up`, `down`, `restart`, `hold`, `resume` of the project's hierarchy; two launches that change no state), each through the same function the CLI calls, recorded for the local operator. It adds no write path the CLI lacks, and it holds no state of its own.

```
ai-sdlc-control-service --project <root> [--port <n>] [--token-file <path>]
```

## Access rules

- It listens on `127.0.0.1` only.
- At each start it generates a new token and writes it to `control-service.token` in
  `$XDG_CONFIG_HOME/ai-sdlc` (or `~/.config/ai-sdlc`), the directory 0700 and the file 0600.
- A request is refused with 403 unless its Host header is `127.0.0.1:<port>`, then with 401 unless it
  presents the token (`Authorization: Bearer <token>`, or the subprotocol entry `token.<token>`); the
  comparison is constant-time. Both checks run before the connection is upgraded and before any call
  is read.
- There is no one-time link, no cookie and no route that needs no token: a plain HTTP request that
  passes the gate is answered 426.
- A request frame is at most 64 KiB; a response frame at most 8 MiB, else `response-too-large`.

## Events

The service watches `.ai-sdlc/dispatch` (the board), `.ai-sdlc/_decisions` (the decision event log)
and `artifacts/_orchestrator` (the orchestrator event files; `$ARTIFACTS_DIR` replaces `artifacts`).
Only a change to a file the views read counts (`src/view-files.ts`): logs, heartbeats, usage
samples, tick files, lock and temporary files and rewrites with the same content are not reported.
Session state comes from tmux and the session registry, which are not watched: the app's Sessions
view reads it again every 10 s while it is open and visible.
The board reads are kept per project until such a change (at most 5 minutes;
a change under `backlog/` drops them too and makes no event). The service exits when the
project folder and the registry it was started with are both gone.
A burst of changes under one source becomes one event: `{ type: 'changed', project, seq, source }`.
The event names where something changed and carries nothing else; a client re-reads through the
calls. A client whose socket is full misses events, and the gap in `seq` tells it to re-read.
