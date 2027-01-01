# @ai-sdlc/control-contract

The typed contract of the local control service (RFC-0066): every call with a request and a
response schema, every event, and a client that speaks the contract over any WebSocket.
The schemas are `zod` schemas and the TypeScript types are inferred from them. The package
is private until AISDLC-1574.

## Versioning rule

The contract carries a major version (`CONTRACT_VERSION`, `CONTRACT_MAJOR`). **Within a major
version a change is additive only**: a new call, a new optional request field, a new response
field or a new event type. Removing or renaming any of them, making an optional field required,
or changing the meaning of a field needs a new major version.

The `meta` call returns the service version and the contract version. `createControlClient(...).connect()`
calls `meta` and throws `UnsupportedContractError` when the service reports a major version the
client does not know.

`decisions.list` takes an optional `state` of `open` or `closed` (contract 1.11.0); `total` and
`nextCursor` then describe the filtered list.

`resources.read` and `resources.limits` came with contract 1.12.0; both are reads. `resources.warnings` (the open warnings about the host) came with 1.13.0. With 1.19.0, `rfcs.list` may carry `retired` and `rfcs.detail` may carry `goal` (documents of `plans.docsDir`). With 1.21.0, each item of `rfcs.list` may carry `taskTotal`, `landedCount`, `stage` and `next` (`kind`, `text` and, when it names one, the task or question `id`), the list may carry `stages` (plans per stage over the whole list, retired plans left out) and `nextPlanId`, and `rfcs.detail` may carry `stage` and `next`. `runs.list`, `runs.show` and `runs.transcript` (the agent runs of the project and their redacted transcripts, all reads) came with 1.22.0; with 1.23.0 the `logs` page of `runs.show` also carries `noProject` and `skipped`, the counts `cli-logs` prints. See the [runbook](../docs/operations/control-service-runbook.md).

## Error reasons

A failed response carries a `code`, a `message` and, for a cause a client words itself, an optional
`reason` (contract 1.7.0, `ERROR_REASONS`). `store-read-unsupported`: the project's knowledge store
does not serve this kind of read. A client shows the message for a reason it does not know.

## Calls

Every call is a read except the nine in the closed write set below, which the contract marks `write: true` (`writeCallNames`). A list is paged and every response is bounded.

| Group     | Calls                                                                                                                            |
| --------- | -------------------------------------------------------------------------------------------------------------------------------- |
| meta      | `meta`                                                                                                                           |
| projects  | `projects.list`                                                                                                                  |
| resources | `resources.read`, `resources.warnings` (of the machine, need no project), `resources.limits`                                                        |
| hierarchy | `hierarchy.roster`, `hierarchy.status`, `hierarchy.boardCounts`, `hierarchy.heldPrs`, `hierarchy.watchdog`, `hierarchy.paneTail`, `hierarchy.verdict`, `hierarchy.escalations`, `hierarchy.escalation`, `hierarchy.logTail` (contract 1.3.0: each takes a task id from a list the service returned, never a path, and has a size bound; a log tail goes only to the asking connection and into no event) |
| decisions | `decisions.list`, `decisions.show`, `decisions.evidence`, `decisions.researchStatus`, `decisions.proposalStatus`                                         |
| knowledge | `knowledge.query`, `knowledge.related`, `knowledge.graph`, `knowledge.tree`, `knowledge.get`                                                                        |
| backlog   | `backlog.list`, `backlog.show`                                                                                                   |
| worktrees | `worktrees.list`, `worktrees.diffSummary`, `worktrees.fileDiff`                                                                  |
| rfcs      | `rfcs.list`, `rfcs.show`, `rfcs.detail`                                                                                          |
| memory    | `memory.list`, `memory.show`                                                                                                     |

### Write calls (contract 1.6.0)

The set is closed (RFC-0066, DEC-0482): `decisions.answer`, `decisions.requestResearch` (AISDLC-1662, contract 1.8.0; `plannerNotice` since 1.9.0), `decisions.requestProposal`, `decisions.acceptProposal` and `decisions.discardProposal` (AISDLC-1663, contract 1.10.0: the operator's free-text answer, which the planner replies to and the operator confirms), `hierarchy.up`, `hierarchy.down`,
`hierarchy.restart`, `hierarchy.hold`, `hierarchy.resume`, `projects.add` (contract 1.4.0: registers a project folder in the service's own configuration directory, nothing under the project), the two launches that change no
state, `worktrees.openInEditor` and `hierarchy.openTerminal`, and the four terminal calls of the in-app
terminal (AISDLC-1566, contract 1.6.0): `terminal.open`, `terminal.input`, `terminal.resize` and `terminal.close`,
whose output arrives as `terminal` frames on the connection that opened the terminal only. A write answers `{ ok: true, ... }` or
`{ ok: false, reason }`; a refusal carries the reason the CLI would print. `meta` reports the
`operator` a write is recorded for, and `decisions.answer` must carry that identity as `by`.
There is no call for sending a PR back, editing settings, creating or editing a task, or closing
or merging anything. See `docs/operations/cli-hierarchy.md` for the hook rule that keeps an
executor session from the token.

## Events

One event type, `changed`, naming the project and the source (`board`, `decisions` or
`orchestrator`) with a sequence number that rises by one per project. An event carries no state
and no text; the client re-reads through the calls. `createSequenceTracker` reports a gap, after
which the client re-reads.

## Access

A client connects to `ws://127.0.0.1:<port>` and presents the token from the service's token file
either as `Authorization: Bearer <token>` or, for a client that cannot set headers, as the
WebSocket subprotocol `token.<token>` beside `ai-sdlc-control.v1`.
