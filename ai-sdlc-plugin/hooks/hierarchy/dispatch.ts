// RFC-0058 phase 2 (AISDLC-1035): the dispatch role of the hierarchy hooks module, a model-less host (OQ-6).
// It runs today's `cli-hierarchy tick` on `$.clock.every`, consumes verdict, PR-landed and status messages in
// `session.receive`, renders the board pane and wakes executors with `$.session.send`. It NEVER submits a
// prompt to its model: there is no `prompt.submit` port here, so no code path can. Same call-site rule as
// executor.ts: `$` is only spelled `$.noun.verb(...)` in the handler that builds the ports.
import {
  WRITE_SCRIPT,
  innerText,
  log,
  ran,
  readBinDir,
  readMeasure,
  resolveBoardDir,
  safe,
  senderAddressOf,
  senderOf,
  writeBoardFile,
} from './executor.ts';
import type { Ports } from './executor.ts';

export { readBinDir, resolveBoardDir };

type Any = any;

/** The primitives the dispatch role uses (the executor role's `prompt.submit` is deliberately absent). */
export const DISPATCH_PRIMITIVES = [
  'clock.every',
  'process.run',
  'session.send',
  'ui.open',
  'session.measure',
] as const;

/** Default interval of the tick timer, the current `nextWakeSec` floor of the dispatch loop. */
export const DEFAULT_TICK_MS = 30_000;
/**
 * AISDLC-1379 (RFC-0054 OQ-1 Option D): with the webhook healthy, events are hints and the reconcile and CI sweep
 * run at most this often unless a wake file is newer than the last run.
 */
export const SLOW_RECONCILE_MS = 15 * 60_000;
/** Context size, in tokens, at which the host rotates (120k, OQ-1); rarely reached because it has no model turns. */
export const DISPATCH_ROTATE_AT_TOKENS = 120_000;

const NODE = 'node';
const HIERARCHY_BIN = 'pipeline-cli/bin/cli-hierarchy.mjs';
const CI_BIN = 'pipeline-cli/bin/cli-ci.mjs';
const DISPATCH_BIN = 'pipeline-cli/bin/cli-dispatch.mjs';
const TASK_ID = /\b[A-Z][A-Z0-9]*-\d+(?:\.\d+)*\b/;
const PLANNER_ADDRESSED = /^(?:to\s+planner|planner)\s*[:,-]\s*/i;

export const BOARD_KEY = 'hierarchy/dispatch-board';

/** The host calls the dispatch role makes, each spelled `$.noun.verb(...)` in the handler that builds it. */
export interface DispatchPorts extends Omit<Ports, 'compact' | 'submit'> {
  runProcess: (a: { command: string; args: string[] }) => Promise<Any>;
  send: (a: { to: string; text: string }) => Promise<Any>;
  uiOpen: (a: { id: string; title: string }) => Promise<Any>;
  /** AISDLC-1358: directory `up` records in `cli-bin.json`; the bins run from it. Unset: the repository-relative path. */
  binDir?: string;
}

export interface DispatchOptions {
  tickMs?: number;
  plannerName?: string;
  boardDir?: string;
}

export interface DispatchState {
  enabled?: boolean;
  /** The pane text `ui.render` returns; rebuilt on every tick and consumed event. */
  pane: string[];
  /** Recent event lines shown under the board summary (replaces the model-written tick notes). */
  events: string[];
  /** Blockers of the last tick, shown in the pane. */
  blockers: string[];
  plannerName: string;
  boardDir?: string;
  /** `CLAUDE_PROJECT_DIR` as read by the registering module through `$.env.get`. */
  projectDir?: string;
  /** Resolved rotation threshold in tokens (config.json `contextThresholds`); the constant when unset. */
  rotateAt?: number;
  /** Roster name of this session; keys the module heartbeat file. */
  sessionName?: string;
  /** Host version recorded in the heartbeat. */
  hostVersion?: string;
  uiOpened?: boolean;
  /** Last blockers text sent to the planner; a changed list is announced once. */
  lastBlockers: string;
  /** Text of the last tick failure escalated; the same failure is escalated once, not on every timer fire. */
  lastTickFailure: string;
  /** Tick counter; with `lastWoke` it gives a woken executor a one-tick back-off (AISDLC-1089). */
  tickNo?: number;
  /** Executor name -> tick number it was last sent `enqueue`. */
  lastWoke?: Record<string, number>;
  /**
   * AISDLC-1464: session name -> the `at` of the rotate request last delivered to it. In memory only: a
   * restarted dispatch sends `rotate` again for each pending marker, which is intended (a session already
   * rotating ignores the repeat, and the tick drops a marker once its session is back under threshold).
   */
  rotateSent?: Record<string, string>;
  /** AISDLC-1446: ids of queued messages already delivered; the tick drops them once marked delivered. */
  messageSent?: Record<string, true>;
  /** Epoch ms of the last reconcile this host ran from the timer (AISDLC-1379). */
  lastReconcileAt?: number;
  /** `.reconcile-wake` mtime the last reconcile accounted for (AISDLC-1379). */
  lastWakeSeen?: number;
  /** Number of in-flight ticks: a slow tick must not overlap the next. */
  ticking: boolean;
}

export function newDispatchState(options?: DispatchOptions): DispatchState {
  return {
    pane: ['board: waiting for the first tick'],
    events: [],
    blockers: [],
    plannerName: options?.plannerName ?? 'planner',
    ...(options?.boardDir ? { boardDir: options.boardDir } : {}),
    lastBlockers: '',
    lastTickFailure: '',
    ticking: false,
  };
}

/**
 * Records `{address: argv[2], name: argv[3]}` in the JSON array in argv[1] (newest 50, creating the directory).
 * An earlier entry with the same address or the same non-empty name is replaced, so a relaunched sender's
 * stale address does not linger beside its new one; a bare-string entry from the older shape is kept as is.
 */
const RECEIVED_SCRIPT =
  "const fs=require('fs');const f=process.argv[1];fs.mkdirSync(require('path').dirname(f),{recursive:true});let a=[];try{a=JSON.parse(fs.readFileSync(f,'utf8'))}catch(e){}if(!Array.isArray(a))a=[];const ad=process.argv[2],nm=process.argv[3]||'';a=a.filter(x=>{const xa=typeof x==='string'?x:x&&x.address;const xn=typeof x==='string'?'':x&&x.name||'';return xa!==ad&&!(nm&&xn===nm)});a.push(nm?{address:ad,name:nm}:{address:ad});fs.writeFileSync(f,JSON.stringify(a.slice(-50)))";

/**
 * AISDLC-1080: remember the verified `from` address of a received cross-session message in
 * `<board-dir>/handoff/received-<name>.json`, the list `cli-hierarchy send` accepts as a reply target
 * besides roster names. Never throws; a host without `process.run` just records nothing.
 */
export async function recordReceivedSender(
  run: (a: { command: string; args: string[] }) => Promise<Any>,
  boardDir: string | undefined,
  name: string,
  raw: string,
  projectDir?: string,
): Promise<void> {
  const from = senderAddressOf(raw);
  if (!/^uds:\/[A-Za-z0-9._/-]+\.sock$/.test(from)) return;
  const board = await resolveBoardDir(run, boardDir, projectDir);
  if (!board) return;
  const file = `${board}/handoff/received-${name}.json`;
  await safe(
    () =>
      run({
        command: NODE,
        args: ['-e', RECEIVED_SCRIPT, file, from, senderOf(raw) === from ? '' : senderOf(raw)],
      }),
    'process.run',
  );
}

/**
 * AISDLC-1061: record whether the module loaded in `<board-dir>/handoff/module-<name>.json`, which
 * `cli-hierarchy status`, `up` and `doctor` read. Never throws: a host without `process.run` just leaves
 * the file absent, which those commands report as `absent`.
 */
export async function writeModuleHealth(
  run: (a: { command: string; args: string[] }) => Promise<Any>,
  boardDir: string | undefined,
  name: string,
  health: { state: 'loaded' | 'refused' | 'failing'; reason?: string; version?: string },
  storeSet?: (k: string, v: unknown) => Promise<Any>,
  projectDir?: string,
): Promise<void> {
  const board = await resolveBoardDir(run, boardDir, projectDir);
  const record = { ...health, at: new Date().toISOString() };
  const body = JSON.stringify(record);
  // AISDLC-1082: the plugin store copy survives a host whose `process.run` cannot write the board file.
  // `readModuleHealth` falls back to this store key when the board file is absent.
  if (storeSet) await safe(() => storeSet(`hierarchy/health/${name}`, record));
  if (!board) return;
  const file = `${board}/handoff/module-${name}.json`;
  const r = await safe(() => run({ command: NODE, args: ['-e', WRITE_SCRIPT, file, body] }));
  const v = (r.value ?? {}) as Any;
  const code = v.exitCode ?? v.status ?? v.code;
  if (r.ok && typeof code === 'number' && code !== 0) {
    const msg = `process.run node -e health write exited ${code}: ${String(v.stderr ?? '').slice(0, 200)}`;
    await safe(() => Promise.reject(new Error(msg)), 'process.run');
  }
}

const EVENT_LIMIT = 10;

function note(state: DispatchState, line: string): void {
  state.events = [...state.events, line].slice(-EVENT_LIMIT);
}

function boardArgs(state: DispatchState): string[] {
  return state.boardDir ? ['--board-dir', state.boardDir] : [];
}

/** Run a pipeline-cli bin through `$.process.run`; never throws. stdout is returned verbatim. */
export async function runCli(
  p: DispatchPorts,
  bin: string,
  args: string[],
): Promise<{
  ok: boolean;
  stdout: string;
  stderr: string;
  code: unknown;
  signal?: string;
  rejected?: string;
}> {
  const file = p.binDir ? `${p.binDir.replace(/[\\/]+$/, '')}/${bin.split('/').pop()}` : bin;
  const r = await safe(() => p.runProcess({ command: NODE, args: [file, ...args] }));
  // AISDLC-1479: the run itself rejected (a host timeout or kill), so there is no child exit code to report.
  if (!r.ok) return { ok: false, stdout: '', stderr: '', code: undefined, rejected: r.error ?? '' };
  const v = (r.value ?? {}) as Any;
  const code = v.exitCode ?? v.status ?? v.code ?? 0;
  return {
    ok: r.ok && code === 0,
    stdout: String(v.stdout ?? ''),
    stderr: String(v.stderr ?? ''),
    code,
    ...(typeof v.signal === 'string' && v.signal ? { signal: v.signal } : {}),
  };
}

function parseJson(text: string): Any {
  try {
    return JSON.parse(text.trim().split('\n').filter(Boolean).pop() ?? '');
  } catch {
    return null;
  }
}

/** Build the pane from `cli-hierarchy status --json` (roster, queue, inflight, done, failed) and the blockers. */
export function renderBoard(status: Any, blockers: string[], events: string[]): string[] {
  const out: string[] = ['== roster =='];
  const rows: Any[] = Array.isArray(status?.rows) ? status.rows : [];
  if (rows.length === 0) out.push('(no sessions)');
  for (const r of rows) {
    out.push(
      `${r.entry?.role ?? '?'} ${r.entry?.name ?? '?'} ${r.state ?? '?'}` +
        (r.inflightTask ? ` inflight ${r.inflightTask}` : ''),
    );
  }
  const b = status?.board ?? {};
  out.push('== queue ==', `queued ${b.queued ?? 0}`);
  out.push('== inflight ==', `inflight ${b.inflight ?? 0}`);
  for (const r of rows) if (r.inflightTask) out.push(`${r.entry?.name}: ${r.inflightTask}`);
  out.push('== done ==', `done ${b.done ?? 0}`);
  out.push('== failed ==', `failed ${b.failed ?? 0}`);
  out.push('== blockers ==');
  const all = [
    ...blockers,
    ...((status?.blocked ?? []) as Any[]).map((x) => `${x.taskId}: ${x.reason}`),
  ];
  if (all.length === 0) out.push('none');
  else out.push(...all);
  if (events.length) out.push('== events ==', ...events);
  return out;
}

async function currentStatus(p: DispatchPorts, state: DispatchState): Promise<Any> {
  const r = await runCli(p, HIERARCHY_BIN, ['status', '--json', ...boardArgs(state)]);
  return r.ok ? parseJson(r.stdout) : null;
}

/** Rebuild the pane from the board and persist it in `$.store` so a rotation keeps it. */
export async function refreshPane(p: DispatchPorts, state: DispatchState): Promise<Any> {
  const status = await currentStatus(p, state);
  state.pane = renderBoard(status, state.blockers, state.events);
  await safe(() => p.storeSet(BOARD_KEY, state.pane));
  return status;
}

export const REFRESH_TIMEOUT_MS = 20_000;

/** Run `fn`; resolve `ok` or the failure reason. Never throws. */
export async function attempt(fn: () => Promise<Any> | Any): Promise<string> {
  try {
    await fn();
    return 'ok';
  } catch (err) {
    return String((err as Any)?.message ?? err ?? 'rejected');
  }
}

/** `refreshPane` bounded by a timeout so a hung `cli-hierarchy status` cannot wedge the pane. */
export async function refreshPaneBounded(
  p: DispatchPorts,
  state: DispatchState,
  ms: number = REFRESH_TIMEOUT_MS,
): Promise<string> {
  let timer: Any;
  const limit = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(`timed out after ${ms} ms`), ms);
  });
  const work = attempt(async () => {
    const status = await refreshPane(p, state);
    if (status == null) throw new Error('status unavailable');
  });
  const r = await Promise.race([work, limit]);
  clearTimeout(timer);
  return r;
}

/**
 * AISDLC-1464: record the last `$.session.send` to `to` in `<board>/handoff/sent-<to>.json`, so
 * `cli-hierarchy status` can set it beside the receiver's receipt. Never throws.
 */
export async function recordSend(
  p: DispatchPorts,
  state: DispatchState,
  to: string,
  text: string,
  ok: boolean,
): Promise<void> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(to)) return;
  const body = JSON.stringify({
    to,
    from: state.sessionName ?? 'operator-dispatch',
    text: text.slice(0, 80),
    ok,
    at: new Date().toISOString(),
  });
  await writeBoardFile(p.runProcess, state, `handoff/sent-${to}.json`, body);
}

/**
 * AISDLC-1464: deliver each rotate request the tick reports (`cli-hierarchy clear` and the tick record
 * them; neither types into a pane nor writes to a socket) as `rotate` through `$.session.send`, which the
 * target's module consumes. A request is sent once per recorded time; a refused send is retried next tick.
 */
export async function deliverRotateRequests(
  p: DispatchPorts,
  state: DispatchState,
  requests: unknown,
): Promise<void> {
  if (!requests || typeof requests !== 'object') return;
  const sent = (state.rotateSent ??= {});
  for (const [name, at] of Object.entries(requests as Record<string, unknown>)) {
    if (typeof at !== 'string' || sent[name] === at || name === state.sessionName) continue;
    const r = await safe(() => p.send({ to: name, text: 'rotate' }));
    const ok = ran(r);
    await recordSend(p, state, name, 'rotate', ok);
    if (ok) sent[name] = at;
    note(state, ok ? `rotate sent to ${name}` : `rotate to ${name} refused`);
  }
}

/**
 * AISDLC-1446: deliver each queued message the tick reports (`message-requests/<id>.json`, written by a CLI
 * such as the operator digest veto, since `cli-hierarchy send` delivers nothing) through `$.session.send`,
 * then write `<id>.delivered` so the next tick drops the request. A refused send is retried next tick.
 */
export async function deliverMessageRequests(
  p: DispatchPorts,
  state: DispatchState,
  requests: unknown,
): Promise<void> {
  if (!Array.isArray(requests)) return;
  const sent = (state.messageSent ??= {});
  for (const req of requests as Any[]) {
    if (!req || typeof req !== 'object') continue;
    const { id, to, text } = req;
    if (typeof id !== 'string' || !/^[0-9]+-[a-z0-9]+$/.test(id)) continue;
    if (typeof to !== 'string' || typeof text !== 'string' || sent[id]) continue;
    const ok = ran(await safe(() => p.send({ to, text })));
    await recordSend(p, state, to, text, ok);
    if (ok) {
      sent[id] = true;
      await writeBoardFile(p.runProcess, state, `message-requests/${id}.delivered`, '');
    }
    note(state, ok ? `message ${id} sent to ${to}` : `message ${id} to ${to} refused`);
  }
}

/** Wake one executor by roster name. The executor module consumes `enqueue ...` from the dispatch session. */
export async function wake(p: DispatchPorts, name: string, taskId: string): Promise<boolean> {
  const r = await safe(() => p.send({ to: name, text: `enqueue ${taskId}` }));
  const v = r.value as Any;
  return r.ok && !(v && typeof v === 'object' && 'drop' in v);
}

async function wakeIdleExecutors(
  p: DispatchPorts,
  state: DispatchState,
  idle: string[],
  taskIds: string[],
  holdLifted: boolean,
): Promise<void> {
  const tickNo = state.tickNo ?? 0;
  const lastWoke = (state.lastWoke ??= {});
  if (holdLifted) for (const k of Object.keys(lastWoke)) delete lastWoke[k];
  // One-tick back-off: an executor woken last tick and still idle had its claim refused; leave it this tick.
  const ready = idle.filter((n) => lastWoke[n] === undefined || tickNo - lastWoke[n] > 1);
  for (let i = 0; i < Math.min(ready.length, taskIds.length); i++) {
    lastWoke[ready[i]] = tickNo;
    const ok = await wake(p, ready[i], taskIds[i]);
    await recordSend(p, state, ready[i], `enqueue ${taskIds[i]}`, ok);
    note(state, ok ? `woke ${ready[i]} for ${taskIds[i]}` : `wake of ${ready[i]} refused`);
  }
}

/** Tell the planner something, by roster name. The dispatch model is never prompted. */
export async function tellPlanner(p: DispatchPorts, state: DispatchState, text: string) {
  const r = await safe(() => p.send({ to: state.plannerName, text }));
  await recordSend(p, state, state.plannerName, text, ran(r));
  if (!r.ok) await log(p, `send to ${state.plannerName} failed`);
}

/** Write a board escalation file for a result the policy tables cannot classify; announce it once. */
export async function escalate(
  p: DispatchPorts,
  state: DispatchState,
  taskId: string,
  message: string,
): Promise<void> {
  const r = await runCli(p, HIERARCHY_BIN, [
    'escalation-file',
    '--task-id',
    taskId,
    '--message',
    message,
    ...boardArgs(state),
  ]);
  const file = (parseJson(r.stdout) as Any)?.file ?? '(not written)';
  note(state, `escalated ${taskId} to ${state.plannerName}`);
  await tellPlanner(
    p,
    state,
    `escalation for ${taskId}: ${message}. Failure record, log tail and PR check summary: ${file}`,
  );
}

/** AISDLC-1358: the heartbeat reports the last tick result; `loaded` only after a tick returned one. */
async function recordHealth(
  p: DispatchPorts,
  state: DispatchState,
  h: { state: 'loaded' | 'failing'; reason?: string },
): Promise<void> {
  if (!state.sessionName) return;
  await writeModuleHealth(
    p.runProcess,
    state.boardDir,
    state.sessionName,
    { ...h, ...(state.hostVersion ? { version: state.hostVersion } : {}) },
    p.storeSet,
    state.projectDir,
  );
}

const firstLineOf = (r: { stderr?: string; stdout?: string; rejected?: string }): string =>
  (r.rejected !== undefined
    ? `process run rejected: ${r.rejected || 'no message'}`
    : ((r.stderr || r.stdout || '').split('\n').find((l) => l.trim()) ?? 'no output')
  ).slice(0, 160);

/**
 * AISDLC-1379: true when this timer fire must run the reconcile and CI sweep. Always at the fast cadence unless the
 * tick reports a healthy webhook; then only on a newer wake file or after {@link SLOW_RECONCILE_MS}. Records the run.
 */
export function reconcileDue(
  state: DispatchState,
  gate: { class?: unknown; wakeAtMs?: unknown } | undefined,
  nowMs: number = Date.now(),
): boolean {
  const wake = typeof gate?.wakeAtMs === 'number' ? gate.wakeAtMs : 0;
  const healthy = gate?.class === 'healthy';
  const last = state.lastReconcileAt;
  const due =
    !healthy ||
    last === undefined ||
    nowMs - last >= SLOW_RECONCILE_MS ||
    wake > (state.lastWakeSeen ?? 0);
  if (due) {
    state.lastReconcileAt = nowMs;
    state.lastWakeSeen = wake;
  }
  return due;
}

/** One tick: run `cli-hierarchy tick`, wake executors for ingested work, escalate, refresh the pane. */
export async function tick(p: DispatchPorts, state: DispatchState): Promise<void> {
  if (state.ticking) return;
  state.ticking = true;
  try {
    p.binDir = await readBinDir(p.runProcess, state.boardDir, state.projectDir);
    const startedMs = Date.now();
    const r = await runCli(p, HIERARCHY_BIN, ['tick', ...boardArgs(state)]);
    const result = parseJson(r.stdout) as Any;
    if (!r.ok || !result || typeof result !== 'object') {
      const took = ((Date.now() - startedMs) / 1000).toFixed(1);
      // AISDLC-1479: a rejected run has no child output or exit code; name the rejection instead.
      const rejected =
        r.rejected !== undefined ? `process run rejected: ${r.rejected || 'no message'}` : '';
      const firstLine = rejected || (r.stderr || r.stdout).split('\n')[0] || 'no output';
      note(state, `tick failed: ${firstLine}`);
      await recordHealth(p, state, { state: 'failing', reason: firstLine.slice(0, 200) });
      // AISDLC-1382: name how it ended and how long it ran, so an empty-output failure under load says something.
      const ended = r.signal ? `signal ${r.signal}` : `exit code ${String(r.code)}`;
      const output = (r.stderr || r.stdout).trim() || 'no output';
      const failure = rejected
        ? `cli-hierarchy tick did not return a result: ${rejected}`.slice(0, 450)
        : `cli-hierarchy tick did not return a result: ${output}`.slice(0, 450);
      if (failure !== state.lastTickFailure) {
        state.lastTickFailure = failure;
        await escalate(
          p,
          state,
          'TICK',
          rejected ? `${failure} (after ${took}s)` : `${failure} (${ended}, after ${took}s)`,
        );
      }
      await refreshPane(p, state);
      return;
    }
    state.lastTickFailure = '';
    await recordHealth(p, state, { state: 'loaded' });
    state.blockers = Array.isArray(result.blockers) ? result.blockers.map(String) : [];
    const ingested: string[] = ((result.ingested ?? []) as Any[]).flatMap((x) => x.tasks ?? []);
    note(
      state,
      `tick: ${ingested.length} ingested, ${(result.verdicts ?? []).length} verdicts, ${result.wakeReason ?? ''}`.trim(),
    );
    for (const e of (result.escalations ?? []) as Any[]) {
      await escalate(p, state, String(e.taskId ?? 'UNKNOWN'), String(e.message ?? ''));
    }
    for (const rep of (result.reports ?? []) as Any[]) {
      await tellPlanner(
        p,
        state,
        typeof rep === 'string' ? rep : String(rep.text ?? rep.message ?? JSON.stringify(rep)),
      );
    }
    await deliverRotateRequests(p, state, result.rotateRequests);
    await deliverMessageRequests(p, state, result.messageRequests);
    const blockersText = state.blockers.join('\n');
    if (blockersText !== state.lastBlockers) {
      state.lastBlockers = blockersText;
      if (blockersText) await tellPlanner(p, state, `blockers changed:\n${blockersText}`);
    }
    // The old loop ran the PR reconciler and the CI sweep after every tick; `cli-ci sweep` throttles itself to 15 minutes.
    const failures: string[] = [];
    if (reconcileDue(state, result.webhookGate)) {
      const rec = await runCli(p, DISPATCH_BIN, ['reconcile', ...boardArgs(state)]);
      if (!rec.ok) {
        note(state, 'reconcile failed');
        failures.push(`reconcile failed: ${firstLineOf(rec)}`);
      } else {
        // AISDLC-1095: the reconciler dedupes (routeOnce); forward only the routings new this run.
        for (const line of newRoutingLines(rec.stdout)) {
          await tellPlanner(p, state, `reconciler routed a PR to you: ${line}`);
        }
      }
      const sweep = await runCli(p, CI_BIN, ['sweep', ...boardArgs(state)]);
      if (!sweep.ok) {
        note(state, 'cli-ci sweep failed');
        failures.push(`cli-ci sweep failed: ${firstLineOf(sweep)}`);
      }
    }
    // AISDLC-1357: a failing reconcile or sweep reaches `status`; the next clean tick writes `loaded` again.
    if (failures.length > 0) {
      await recordHealth(p, state, { state: 'failing', reason: failures.join('; ').slice(0, 300) });
    }
    const status = await refreshPane(p, state);
    state.tickNo = (state.tickNo ?? 0) + 1;
    const strings = (v: Any): string[] =>
      Array.isArray(v) ? v.filter((x: unknown): x is string => typeof x === 'string') : [];
    const idle = Array.isArray(result.idleExecutors)
      ? strings(result.idleExecutors)
      : ((status?.rows ?? []) as Any[])
          .filter((r) => r.entry?.role === 'executor' && r.state === 'idle' && !r.inflightTask)
          .map((r) => String(r.entry.name));
    const tasks = [
      ...new Set([...strings(result.eligibleQueued), ...(result.held ? [] : ingested)]),
    ];
    if (idle.length && tasks.length) {
      await wakeIdleExecutors(p, state, idle, tasks, result.holdLifted === true);
      await refreshPane(p, state);
    }
  } finally {
    state.ticking = false;
  }
}

/** One line per routing the reconciler reports as new in its JSON output; none for other output. */
export function newRoutingLines(stdout: string): string[] {
  let report: Any;
  try {
    report = JSON.parse(stdout.trim().split('\n').pop() ?? '');
  } catch {
    return [];
  }
  const lines: string[] = [];
  for (const a of (report?.acted ?? []) as Any[]) {
    if (a?.action === 'route-to-planner') {
      lines.push(`#${a.pr}${a.note ? ` ${String(a.note)}` : ''}`.slice(0, 500));
    }
  }
  if (report?.routed?.action === 'route-to-planner') {
    lines.push(String(report.routed.text ?? '').slice(0, 500));
  }
  return lines;
}

export type Classified =
  | { kind: 'verdict'; taskId: string; text: string }
  | { kind: 'landed'; pr: string; text: string }
  | { kind: 'status'; text: string }
  | { kind: 'planner'; text: string }
  | { kind: 'unknown'; text: string };

/** AISDLC-1382: an executor's status line, `<TASK-ID> <outcome>, PR <n>, decisions <ids>`. */
const EXECUTOR_STATUS =
  /^([A-Z][A-Z0-9]*-\d+(?:\.\d+)*)\s+(?:success|failed|failure|parked|blocked|aborted|timeout|iterate-needed)\b/;

/** Classify a message by its text; the sender is recorded for the pane but never trusted for authority. */
export function classify(text: string): Classified {
  const planner = PLANNER_ADDRESSED.exec(text);
  if (planner) return { kind: 'planner', text: text.slice(planner[0].length) };
  if (/^verdict\b/i.test(text)) {
    const id = TASK_ID.exec(text)?.[0];
    if (id) return { kind: 'verdict', taskId: id, text };
  }
  if (/^(?:pr[- ]?landed|landed)\b/i.test(text)) {
    const pr = /#?(\d+)/.exec(text)?.[1];
    if (pr) return { kind: 'landed', pr, text };
  }
  if (/^(status|ack|ping|idle)\b/i.test(text)) return { kind: 'status', text };
  const line = EXECUTOR_STATUS.exec(text);
  if (line) return { kind: 'verdict', taskId: line[1]!, text };
  return { kind: 'unknown', text };
}

/**
 * AISDLC-1382: some senders repeat their own name in the text (`<name>: <text>`) after the
 * envelope already carries it; strip that copy so the text is classified, not escalated.
 */
export function stripSenderPrefix(text: string, sender: string): string {
  let out = text;
  while (sender && out.startsWith(`${sender}:`)) out = out.slice(sender.length + 1).trimStart();
  return out;
}

/** Consume one message. Returns the label the hook reports as consumed; never prompts the model. */
export async function handleMessage(
  p: DispatchPorts,
  state: DispatchState,
  raw: string,
): Promise<string> {
  const sender = senderOf(raw) || 'unknown';
  const text = stripSenderPrefix(innerText(raw), sender);
  const c = classify(text);
  switch (c.kind) {
    case 'planner':
      await tellPlanner(p, state, `from ${sender}: ${c.text}`);
      note(state, `forwarded ${sender} message to ${state.plannerName}`);
      break;
    case 'verdict': {
      const r = await runCli(p, DISPATCH_BIN, [
        'collect-verdicts',
        '--include-failed',
        'true',
        ...boardArgs(state),
      ]);
      note(state, `verdict ${c.taskId} from ${sender}${r.ok ? '' : ' (collect failed)'}`);
      // The tick is the policy applier for verdicts (clear, unblocking playbook); run it now, not at the next timer.
      await tick(p, state);
      return 'hierarchy:verdict';
    }
    case 'landed': {
      const r = await runCli(p, DISPATCH_BIN, ['reconcile', '--pr', c.pr, ...boardArgs(state)]);
      note(state, `PR #${c.pr} landed${r.ok ? '' : ' (reconcile failed)'}`);
      break;
    }
    case 'status':
      note(state, `status from ${sender}: ${c.text.slice(0, 80)}`);
      break;
    default: {
      // Not a shape the tables know: write it for the planner instead of prompting the model.
      const id = TASK_ID.exec(text)?.[0] ?? 'UNKNOWN';
      await escalate(p, state, id, `unclassified message from ${sender}: ${text.slice(0, 300)}`);
    }
  }
  await refreshPane(p, state);
  return `hierarchy:${c.kind}`;
}

/** Rotate the host: handoff write, then clear. The host has no summary to lose, so there is no compact fallback. */
export async function rotateHost(p: DispatchPorts, state: DispatchState): Promise<void> {
  await safe(() =>
    p.runCommand({ command: 'ai-sdlc:hierarchy', args: 'handoff write --role operator-dispatch' }),
  );
  await p.storeSet(BOARD_KEY, state.pane);
  note(state, 'rotating');
  await safe(() => p.runCommand({ command: 'clear' }));
}

/** Event handlers, called by the module's single registration point (register.tsx) for the armed role. */
export async function dispatchSessionReceive(
  state: DispatchState,
  $: Any,
  e: Any,
  next: Any,
): Promise<Any> {
  const p: DispatchPorts = {
    storeGet: (k) => $.store.get(k),
    storeSet: (k, v) => $.store.set(k, v),
    runCommand: (a) => $.command.run(a),
    runProcess: (a) => $.process.run([a.command, ...a.args]),
    send: (a) => $.session.send(a),
    uiOpen: (a) => $.ui.open(a),
  };
  if (!state.enabled) return next(e);
  // A failure here must never prompt the model: consume the message and let the next tick show the state.
  return handleMessage(p, state, String(e?.text ?? '')).then(
    (consumed) => ({ consumed }),
    () => ({ consumed: 'hierarchy:error' }),
  );
}

export async function dispatchUiRender(
  state: DispatchState,
  _$: Any,
  e: Any,
  next: Any,
): Promise<Any> {
  if (!state.enabled) return next(e);
  return { lines: state.pane, text: state.pane.join('\n') };
}

export async function dispatchSessionMeasure(
  state: DispatchState,
  $: Any,
  e: Any,
  next: Any,
): Promise<Any> {
  if (!state.enabled) return next(e);
  const p: DispatchPorts = {
    storeGet: (k) => $.store.get(k),
    storeSet: (k, v) => $.store.set(k, v),
    runCommand: (a) => $.command.run(a),
    runProcess: (a) => $.process.run([a.command, ...a.args]),
    send: (a) => $.session.send(a),
    uiOpen: (a) => $.ui.open(a),
  };
  if ((await readMeasure(p, undefined, e)) >= (state.rotateAt ?? DISPATCH_ROTATE_AT_TOKENS))
    await rotateHost(p, state);
  return next(e);
}
