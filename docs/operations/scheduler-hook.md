# Scheduler hook (AISDLC-1513)

An Apache-2.0 extension point in the dispatch tick. When `scheduler.url` is set, each tick loads a scheduler plugin resolved from the adopter's install and calls it once. Upstream ships the hook and this contract only; the plugin is adopter code and is never vendored, required or imported by name here.

## Configuration

A `scheduler` block in `<board-dir>/config.json` (the file that also holds `contextThresholds`):

```json
{ "scheduler": { "url": "https://scheduler.example", "plugin": "@acme/ai-sdlc-scheduler", "timeoutMs": 10000 } }
```

| Key         | Meaning                                                                                                          |
| ----------- | ---------------------------------------------------------------------------------------------------------------- |
| `url`       | The scheduler service address. Setting it turns the hook on; with it unset nothing below applies.                |
| `plugin`    | Package name (resolved from the repo root's install) or a path (`./x.mjs`, relative to the repo root).            |
| `timeoutMs` | Time limit for one call, positive integer, default 10000.                                                        |

## Contract

The plugin module exports `tick(ctx)` (a named export or the default export's `tick`). The type is `SchedulerPlugin` in `pipeline-cli/src/hierarchy/scheduler-hook.ts`, exported from the hierarchy index. `ctx` is a `SchedulerTickContext`:

- `board`: a read-only snapshot of task ids for `queue`, `blocked` and `inflight`, plus `verdicts` (`taskId`, `outcome`).
- `workerId`: the roster's dispatch worker id (`scheduler` when the watch scheduler ticks with no dispatch session running).
- `url`: the configured `scheduler.url`.
- `enqueue(entries)`: enqueues manifests through the same validation as `cli-dispatch enqueue` (`enqueueTasks`). Only `taskId`, `after`, `sequenceGroup`, `priority` and `wave` are read. It throws, writing nothing, when the board is held (`cli-hierarchy hold`), or a task has `dispatchable: false` or a `blocked.reason`.

The plugin runs inside the dispatch host process, or the child of `cli-hierarchy tick --by scheduler`, once per roster per tick, with no model turn. It is responsible for registering one worker per roster with the coordinator and renewing claims each tick. It receives no merge, push or signing capability.

## When it runs

`runDispatchTick` calls the hook, so the host timer and the watch scheduler both fire it. While a hook is configured, `hostWatchCheck` also ticks on an empty queue (after the usual staleness and single-flight checks), so a down host with only inflight or blocked work keeps renewing claims. With `scheduler.url` unset the board is untouched: the hook makes one read of `config.json`, resolves no module and writes nothing, and `hostWatchCheck` keeps its early return.

## Failure handling

A plugin that fails to resolve, throws, or exceeds `timeoutMs` is skipped for that tick; the rest of the tick (claims, reconcile, requeue) completes. The failure is:

- appended to `<board-dir>/scheduler-hook-events.jsonl`,
- written to `<board-dir>/scheduler-hook.json` (last run state),
- reported as a progress line in the tick result, and
- shown by `cli-hierarchy status` as `scheduler hook: FAILED ...`. A configured hook with no `plugin` is also a `FAILED` line, never a silent no-op.

A timeout cannot stop a plugin that keeps running; it only stops the tick waiting for it.
