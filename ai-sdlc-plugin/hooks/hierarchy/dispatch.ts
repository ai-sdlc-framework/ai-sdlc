// RFC-0058 phase 2 (AISDLC-1035): the dispatch role of the hierarchy hooks module. The loop is code (OQ-6).
// It runs today's `cli-hierarchy tick` on `$.clock.every`, consumes verdict, PR-landed and status messages in
// `session.receive`, renders the board pane and wakes executors with `$.session.send`.
// RFC-0063 phase 3 (AISDLC-1533): the model is prompted for exactly one reason, a KPI breach episode (see
// `kpiWakePrompts`): when it opens or reopens, and once more when its acknowledgement window ends unacknowledged.
// Same call-site rule as executor.ts: `$` is only spelled `$.noun.verb(...)` in the handler that builds the ports.
import {
  WRITE_SCRIPT,
  hierarchyKey,
  innerText,
  log,
  ran,
  HOOKS_MODULE_BUILD,
  readBinDir,
  readMeasure,
  resolveBoardDir,
  rosterPlannerName,
  rosterRole,
  safe,
  senderAddressOf,
  senderOf,
  writeBoardFile,
} from './executor.ts';
import type { Ports } from './executor.ts';
import { ACTION, INFORMATION, dropHeldBlockers, flushNotices, postNotice } from './notices.ts';
import { tierNotices } from './tier-notices.ts';
import type { RecordSend } from './notices.ts';
import { WORK_ITEM_ID_SOURCE } from './work-item-id.ts';

export { readBinDir, resolveBoardDir };

type Any = any;

/** The primitives the dispatch role uses; `prompt.submit` is for the KPI episode wake only (AISDLC-1533). */
export const DISPATCH_PRIMITIVES = [
  'clock.every',
  'process.run',
  'session.send',
  'ui.open',
  'session.measure',
  'prompt.submit',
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
const TASK_ID = new RegExp(`\\b${WORK_ITEM_ID_SOURCE}\\b`);
const PLANNER_ADDRESSED = /^(?:to\s+planner|planner)\s*[:,-]\s*/i;

export const BOARD_KEY = 'dispatch-board';
/** AISDLC-1498: reenter requests that arrived during a tick; kept in `$.store` so a reload keeps them. */
export const REENTER_QUEUE_KEY = 'dispatch-reenter-queue';

export interface QueuedReenter {
  sender: string;
  request: ReenterRequest;
  /** ISO time the request was queued; the pane shows its age. */
  at: string;
}

/** The host calls the dispatch role makes, each spelled `$.noun.verb(...)` in the handler that builds it. */
export interface DispatchPorts extends Omit<Ports, 'compact'> {
  runProcess: (a: { command: string; args: string[] }) => Promise<Any>;
  send: (a: { to: string; text: string }) => Promise<Any>;
  uiOpen: (a: { id: string; title: string }) => Promise<Any>;
  /** AISDLC-1358: directory `up` and `restart` record in `cli-bin.json`; the bins run from it. Unset: the repository-relative path. */
  binDir?: string;
  /**
   * AISDLC-1517: read and clear the one key the module wrote before keys carried a project
   * (`LEGACY_REENTER_QUEUE_KEY`), only to drop what it holds. Every other key goes through `storeGet`/`storeSet`.
   */
  legacyReenterGet?: () => Promise<Any>;
  legacyReenterClear?: () => Promise<Any>;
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
  /** The `plannerName` option, else the literal `planner`: the last resort when the roster names none. */
  plannerName: string;
  /** True when the `plannerName` option was set; it then wins over the roster (AISDLC-1678). */
  plannerConfigured?: boolean;
  boardDir?: string;
  /** `CLAUDE_PROJECT_DIR` as read by the registering module through `$.env.get`. */
  projectDir?: string;
  /** Resolved rotation threshold in tokens (config.json `contextThresholds`); the constant when unset. */
  rotateAt?: number;
  /** Roster name of this session; keys the module heartbeat file. */
  sessionName?: string;
  /** AISDLC-1517: the roster's project of this session; scopes every plugin-store key. */
  project?: string;
  /** Host version recorded in the heartbeat. */
  hostVersion?: string;
  uiOpened?: boolean;
  /** Last blockers text sent to the planner; a changed list is announced once. */
  lastBlockers: string;
  /** AISDLC-1514: the refusal line of the last tick, how many ticks in a row repeated it, and whether the planner was told. */
  refusal?: { line: string; count: number; told: boolean };
  /** AISDLC-1550: true once the planner was told `status --json` could not be parsed; cleared by the next good parse. */
  statusFailureTold?: boolean;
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
  /** AISDLC-1682: serialises changes to the kept-notices file. */
  noticeChain?: Promise<unknown>;
  /** Epoch ms of the last reconcile this host ran from the timer (AISDLC-1379). */
  lastReconcileAt?: number;
  /** `.reconcile-wake` mtime the last reconcile accounted for (AISDLC-1379). */
  lastWakeSeen?: number;
  /** AISDLC-1498: mirror of the stored reenter queue, for the pane. */
  reenters?: QueuedReenter[];
  /** Number of in-flight ticks: a slow tick must not overlap the next. */
  ticking: boolean;
}

export function newDispatchState(options?: DispatchOptions): DispatchState {
  return {
    pane: ['board: waiting for the first tick'],
    events: [],
    blockers: [],
    plannerName: options?.plannerName ?? 'planner',
    ...(options?.plannerName ? { plannerConfigured: true } : {}),
    ...(options?.boardDir ? { boardDir: options.boardDir } : {}),
    lastBlockers: '',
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
  const record = { ...health, build: HOOKS_MODULE_BUILD, at: new Date().toISOString() };
  const body = JSON.stringify(record);
  // AISDLC-1082: the plugin store copy survives a host whose `process.run` cannot write the board file.
  // `readModuleHealth` falls back to this store key when the board file is absent.
  if (storeSet) await safe(() => storeSet(`health/${name}`, record));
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

/**
 * AISDLC-1514: an absolute `--board-dir` resolved from the project directory, so a call never follows the
 * session's working directory (a `cd` into a linked worktree would otherwise select that worktree's board).
 * AISDLC-1709: every `runCli` call evaluates this first, so ports no tick has filled get `binDir` here.
 */
async function boardArgs(p: DispatchPorts, state: DispatchState): Promise<string[]> {
  if (!('binDir' in p)) {
    p.binDir = await readBinDir(p.runProcess, state.boardDir, state.projectDir);
  }
  const board = await resolveBoardDir(p.runProcess, state.boardDir, state.projectDir);
  return board ? ['--board-dir', board] : [];
}

/** `--work-dir <project>` for the calls whose caller check compares the working directory. */
function workDirArgs(state: DispatchState): string[] {
  const dir = state.projectDir;
  return dir && (dir.startsWith('/') || /^[A-Za-z]:[\\/]/.test(dir)) ? ['--work-dir', dir] : [];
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

export interface RunEnd {
  ok: boolean;
  code?: unknown;
  signal?: string;
  rejected?: string;
}

/** AISDLC-1507: the one wording for a run that was rejected by the host, signalled, or exited non-zero. */
export function describeRunEnd(r: RunEnd): { rejected: string; ended: string } {
  if (r.rejected !== undefined) {
    const rejected = `process run rejected: ${r.rejected || 'no message'}`;
    return {
      rejected,
      ended: `the host stopped waiting (${rejected}); the outcome is unknown`,
    };
  }
  return { rejected: '', ended: r.signal ? `signal ${r.signal}` : `exit code ${String(r.code)}` };
}

function parseJson(text: string): Any {
  try {
    return JSON.parse(text.trim().split('\n').filter(Boolean).pop() ?? '');
  } catch {
    return null;
  }
}

/** Build the pane from `cli-hierarchy status --json` (roster, queue, inflight, done, failed) and the blockers. */
export function renderBoard(
  status: Any,
  blockers: string[],
  events: string[],
  reenters: QueuedReenter[] = [],
  nowMs: number = Date.now(),
): string[] {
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
  if (reenters.length) {
    out.push('== reenter queue ==');
    for (const q of reenters) {
      const age = Math.max(0, Math.round((nowMs - Date.parse(q.at)) / 1000));
      out.push(`reenter ${q.request.target} from ${q.sender} queued ${age}s ago`);
    }
  }
  if (events.length) out.push('== events ==', ...events);
  return out;
}

async function currentStatus(p: DispatchPorts, state: DispatchState): Promise<Any> {
  const r = await runCli(p, HIERARCHY_BIN, ['status', '--json', ...(await boardArgs(p, state))]);
  const status = r.ok ? parseJson(r.stdout) : null;
  if (status) {
    state.statusFailureTold = false;
    return status;
  }
  // AISDLC-1550: log every failure, tell the planner once until a parse succeeds again.
  const why = r.ok
    ? `stdout of ${r.stdout.length} bytes did not parse`
    : (r.rejected ?? r.stderr.trim().slice(0, 200)) || `exit code ${String(r.code)}`;
  await log(p, `cli-hierarchy status --json unusable: ${why}`);
  if (!state.statusFailureTold) {
    state.statusFailureTold = true;
    await tellPlanner(
      p,
      state,
      `dispatch: cli-hierarchy status --json is unusable (${why}); the board pane is stale`,
      ACTION,
    );
  }
  return null;
}

/** Rebuild the pane from the board and persist it in `$.store` so a rotation keeps it. */
export async function refreshPane(p: DispatchPorts, state: DispatchState): Promise<Any> {
  const status = await currentStatus(p, state);
  state.pane = renderBoard(status, state.blockers, state.events, state.reenters);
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
 * `cli-hierarchy status` can set it beside the receiver's receipt. Never throws. `at` is the time taken
 * before the send started (AISDLC-1728): the receiver can write its receipt before the send returns.
 */
export async function recordSend(
  p: DispatchPorts,
  state: DispatchState,
  to: string,
  text: string,
  ok: boolean,
  at: string,
): Promise<void> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(to)) return;
  const body = JSON.stringify({
    to,
    from: state.sessionName ?? 'operator-dispatch',
    text: text.slice(0, 80),
    ok,
    at,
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
    const sentAt = new Date().toISOString();
    const r = await safe(() => p.send({ to: name, text: 'rotate' }));
    const ok = ran(r);
    await recordSend(p, state, name, 'rotate', ok, sentAt);
    if (ok) sent[name] = at;
    note(state, ok ? `rotate sent to ${name}` : `rotate to ${name} refused`);
  }
}

/** A queued line that runs something is not a notice and is never held or folded (AISDLC-1682). */
const COMMAND_LINE = /^(?:enqueue|rotate|reenter)\b/;

const recorder =
  (p: DispatchPorts, state: DispatchState): RecordSend =>
  (to, text, ok, at) =>
    recordSend(p, state, to, text, ok, at);

/**
 * AISDLC-1446: deliver each queued message the tick reports (`message-requests/<id>.json`, written by a CLI
 * such as the operator digest veto, since `cli-hierarchy send` delivers nothing) through `$.session.send`,
 * then write `<id>.delivered` so the next tick drops the request. A refused send is retried next tick; a
 * notice for a recipient with an unreceipted message is kept and folded (AISDLC-1682).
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
    const information = req.needsAction === INFORMATION;
    if (typeof id !== 'string' || !/^[0-9]+-[a-z0-9]+$/.test(id)) continue;
    if (typeof to !== 'string' || typeof text !== 'string' || sent[id]) continue;
    // AISDLC-1753: a tier notice for this session itself cannot be sent to it; it is submitted here.
    if (to === state.sessionName && text.startsWith('Decision DEC-')) {
      if (ran(await safe(() => p.submit({ text })))) {
        sent[id] = true;
        await writeBoardFile(p.runProcess, state, `message-requests/${id}.delivered`, '');
        await tierNotices(p.runProcess, state, text, '');
        note(state, `message ${id} submitted`);
      }
      continue;
    }
    if (COMMAND_LINE.test(text)) {
      const at = new Date().toISOString();
      const ok = ran(await safe(() => p.send({ to, text })));
      await recordSend(p, state, to, text, ok, at);
      if (ok) {
        sent[id] = true;
        await writeBoardFile(p.runProcess, state, `message-requests/${id}.delivered`, '');
      }
      note(state, ok ? `message ${id} sent to ${to}` : `message ${id} to ${to} refused`);
      continue;
    }
    const outcome = await postNotice(p, state, recorder(p, state), to, {
      text,
      requestIds: [id],
      ...(information ? { needsAction: INFORMATION } : {}),
    });
    if (outcome !== 'held') {
      note(
        state,
        outcome === 'sent' ? `message ${id} sent to ${to}` : `message ${id} to ${to} refused`,
      );
    }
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
  // AISDLC-1543: a dynamic executor (named for its task) serves that task only; never send it another.
  const ready = idle.filter(
    (n) =>
      !/^ai-sdlc-executor-[a-z0-9-]+$/.test(n) &&
      (lastWoke[n] === undefined || tickNo - lastWoke[n] > 1),
  );
  for (let i = 0; i < Math.min(ready.length, taskIds.length); i++) {
    lastWoke[ready[i]] = tickNo;
    const at = new Date().toISOString();
    const ok = await wake(p, ready[i], taskIds[i]);
    await recordSend(p, state, ready[i], `enqueue ${taskIds[i]}`, ok, at);
    note(state, ok ? `woke ${ready[i]} for ${taskIds[i]}` : `wake of ${ready[i]} refused`);
  }
}

/**
 * AISDLC-1689: wake each dynamic executor that waits for its own task, now eligible, with the same
 * one-tick back-off. It is only ever sent its own task (AISDLC-1543).
 */
async function wakeWaitingExecutors(
  p: DispatchPorts,
  state: DispatchState,
  waiting: { name: string; taskId: string }[],
): Promise<void> {
  const tickNo = state.tickNo ?? 0;
  const lastWoke = (state.lastWoke ??= {});
  for (const { name, taskId } of waiting) {
    if (lastWoke[name] !== undefined && tickNo - lastWoke[name] <= 1) continue;
    lastWoke[name] = tickNo;
    const at = new Date().toISOString();
    const ok = await wake(p, name, taskId);
    await recordSend(p, state, name, `enqueue ${taskId}`, ok, at);
    note(state, ok ? `woke ${name} for ${taskId}` : `wake of ${name} refused`);
  }
}

/** The KPI episode events that wake the dispatch model (RFC-0063 phase 3, AISDLC-1533). */
export const KPI_WAKE_KINDS = ['opened', 'reopened', 'unacknowledged'] as const;
const CAUSES =
  'ci|review-backlog|rebase-churn|executor-capacity|external-dependency|task-too-large|other';

export interface KpiWakeEvent {
  kind: (typeof KPI_WAKE_KINDS)[number];
  kpi: string;
  decisionId: string;
  owner?: string;
  reading?: string;
  target?: string;
  prs?: string[];
  ackBy?: string;
  reopenOf?: string;
}

/**
 * The decision function (OQ-1, option a): the prompts this tick result calls for, one per wake the tick
 * reports. The model is woken by a breach episode opening or reopening, and once more by one still
 * unacknowledged when its window ends, and by nothing else: no other field of the result, no verdict, no
 * escalation and no PR routed to the planner produces a prompt.
 */
export function kpiWakePrompts(result: Any, bin = 'pipeline-cli/bin/cli-decisions.mjs'): string[] {
  const wakes: Any[] = Array.isArray(result?.kpiWakes) ? result.kpiWakes : [];
  return wakes
    .filter(
      (w): w is KpiWakeEvent =>
        !!w &&
        (KPI_WAKE_KINDS as readonly string[]).includes(w.kind) &&
        typeof w.decisionId === 'string' &&
        typeof w.kpi === 'string',
    )
    .map((w) => {
      const lead =
        w.kind === 'unacknowledged'
          ? `KPI episode ${w.decisionId} (${w.kpi}) is still unacknowledged: its window ended and the operator has been told.`
          : `KPI episode ${w.decisionId} (${w.kpi}) ${w.kind === 'reopened' ? `reopened ${w.reopenOf ?? 'an earlier episode'}` : 'opened'}.`;
      return [
        lead,
        `Reading: ${w.reading ?? 'unknown'}; target ${w.target ?? 'unknown'}; owner ${w.owner ?? 'operator-dispatch'}.`,
        `Driving PRs: ${w.prs?.length ? w.prs.join('; ') : 'none'}.`,
        `Diagnose the cause from the board and those PRs, then record it${w.ackBy ? ` by ${w.ackBy}` : ''}:`,
        `node ${bin} kpi-ack ${w.decisionId} --cause <${CAUSES}> [--cause-text "<text, required for other>"] --mitigation "<taken or queued>" [--mitigation "..."]`,
        'Record only; carrying out a mitigation is not part of this turn.',
      ].join('\n');
    });
}

/** Submit one prompt per KPI wake; a refused submit is logged and noted, never retried here. */
export async function submitKpiWakes(
  p: DispatchPorts,
  state: DispatchState,
  result: Any,
): Promise<void> {
  const bin = p.binDir
    ? `${p.binDir.replace(/[\\/]+$/, '')}/cli-decisions.mjs`
    : 'pipeline-cli/bin/cli-decisions.mjs';
  for (const text of kpiWakePrompts(result, bin)) {
    const r = await safe(() => p.submit({ text }));
    note(state, ran(r) ? 'woke the dispatch model for a KPI episode' : 'KPI episode wake refused');
    if (!r.ok) await log(p, `kpi wake prompt.submit failed: ${r.error ?? ''}`);
  }
}

/** AISDLC-1678: who the planner is: the configured option, else the roster's running planner. */
export async function plannerTarget(p: DispatchPorts, state: DispatchState): Promise<string> {
  if (state.plannerConfigured) return state.plannerName;
  return (await rosterPlannerName(p.runProcess, state)) || state.plannerName;
}

/**
 * Tell the planner something, by roster name. The dispatch model is not prompted for it. Every sender
 * names the class (AISDLC-1969): {@link INFORMATION} waits for a notice that needs action.
 */
export async function tellPlanner(
  p: DispatchPorts,
  state: DispatchState,
  text: string,
  needsAction: boolean = ACTION,
) {
  const to = await plannerTarget(p, state);
  await notify(p, state, to, text, needsAction);
}

/** AISDLC-1682: a notice to `to`, held while its last one is unreceipted. */
async function notify(
  p: DispatchPorts,
  state: DispatchState,
  to: string,
  text: string,
  needsAction: boolean = ACTION,
) {
  const outcome = await postNotice(p, state, recorder(p, state), to, {
    text,
    ...(needsAction ? {} : { needsAction }),
  });
  if (outcome === 'refused') await log(p, `send to ${to} failed`);
  return outcome;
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
    ...(await boardArgs(p, state)),
  ]);
  const out = parseJson(r.stdout) as Any;
  // AISDLC-1655: folded into a file the planner already heard of.
  if (out?.quiet) {
    note(state, `folded a repeat for ${taskId} into its open escalation`);
    return;
  }
  const file = out?.file ?? '(not written)';
  note(state, `escalated ${taskId} to ${await plannerTarget(p, state)}`);
  await tellPlanner(
    p,
    state,
    `escalation for ${taskId}: ${message}. Failure record, log tail and PR check summary: ${file}`,
    ACTION,
  );
}

/** AISDLC-1577: hand a failed tick to `cli-hierarchy tick-failure`; the planner hears of the one record when it opens. */
async function reportTickFailure(
  p: DispatchPorts,
  state: DispatchState,
  cause: Record<string, unknown>,
): Promise<void> {
  const r = await runCli(p, HIERARCHY_BIN, [
    'tick-failure',
    '--cause',
    JSON.stringify(cause),
    ...(await boardArgs(p, state)),
  ]);
  const out = parseJson(r.stdout) as Any;
  if (out?.opened) {
    note(state, `escalated TICK to ${await plannerTarget(p, state)}`);
    await tellPlanner(
      p,
      state,
      `dispatch ticks are failing (${out.count} in a row): ${String(cause.message).slice(0, 300)}. Record: ${out.file}`,
      ACTION,
    );
  }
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

export const REFUSAL_TELL_AFTER = 3;

/** AISDLC-1514: the same refusal on {@link REFUSAL_TELL_AFTER} consecutive ticks is told to the planner once per episode. */
async function trackRefusal(p: DispatchPorts, state: DispatchState, line: string): Promise<void> {
  if (!/refused;/.test(line)) {
    state.refusal = undefined;
    return;
  }
  const prev = state.refusal;
  const cur = prev && prev.line === line ? prev : { line, count: 0, told: false };
  cur.count += 1;
  state.refusal = cur;
  if (cur.count >= REFUSAL_TELL_AFTER && !cur.told) {
    cur.told = true;
    await tellPlanner(
      p,
      state,
      `dispatch tick refused ${cur.count} times in a row: ${line.slice(0, 300)}`,
      ACTION,
    );
  }
}

/** One tick: run `cli-hierarchy tick`, wake executors for ingested work, escalate, refresh the pane. */
export async function tick(p: DispatchPorts, state: DispatchState): Promise<void> {
  if (state.ticking) return;
  state.ticking = true;
  try {
    p.binDir = await readBinDir(p.runProcess, state.boardDir, state.projectDir);
    const startedMs = Date.now();
    const r = await runCli(p, HIERARCHY_BIN, [
      'tick',
      ...(await boardArgs(p, state)),
      ...workDirArgs(state),
    ]);
    const result = parseJson(r.stdout) as Any;
    if (!r.ok || !result || typeof result !== 'object') {
      const took = ((Date.now() - startedMs) / 1000).toFixed(1);
      // AISDLC-1479: a rejected run has no child output or exit code; name the rejection instead.
      const { rejected, ended } = describeRunEnd(r);
      const firstLine = rejected || (r.stderr || r.stdout).split('\n')[0] || 'no output';
      note(state, `tick failed: ${firstLine}`);
      await trackRefusal(p, state, firstLine);
      await recordHealth(p, state, { state: 'failing', reason: firstLine.slice(0, 200) });
      // AISDLC-1382: name how it ended and how long it ran, so an empty-output failure under load says something.
      const output = (r.stderr || r.stdout).trim() || 'no output';
      const failure = rejected
        ? `cli-hierarchy tick did not return a result: ${rejected}`.slice(0, 450)
        : `cli-hierarchy tick did not return a result: ${output}`.slice(0, 450);
      // AISDLC-1577: consecutive failures share one record (opened at the third); the cause is kept whole.
      const lines = r.stdout.split('\n').filter((l) => l.trim());
      await reportTickFailure(p, state, {
        message: rejected ? `${failure} (after ${took}s)` : `${failure} (${ended}, after ${took}s)`,
        stderr: r.stderr,
        stdoutTail: r.stdout.slice(-2000),
        ...(r.ok && lines.length
          ? { parseFailedLine: (lines.at(-1) as string).slice(0, 500) }
          : {}),
        durationSec: took,
        ended,
      });
      await refreshPane(p, state);
      return;
    }
    state.refusal = undefined;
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
        rep?.needsAction !== INFORMATION,
      );
    }
    await submitKpiWakes(p, state, result);
    await deliverRotateRequests(p, state, result.rotateRequests);
    await deliverMessageRequests(p, state, result.messageRequests);
    const blockersText = state.blockers.join('\n');
    if (blockersText !== state.lastBlockers) {
      state.lastBlockers = blockersText;
      if (blockersText)
        await tellPlanner(p, state, `blockers changed:\n${blockersText}`, INFORMATION);
      else await dropHeldBlockers(p, state);
    }
    // The old loop ran the PR reconciler and the CI sweep after every tick; `cli-ci sweep` throttles itself to 15 minutes.
    const failures: string[] = [];
    if (reconcileDue(state, result.webhookGate)) {
      const rec = await runCli(p, DISPATCH_BIN, ['reconcile', ...(await boardArgs(p, state))]);
      if (!rec.ok) {
        note(state, 'reconcile failed');
        failures.push(`reconcile failed: ${firstLineOf(rec)}`);
      } else {
        // AISDLC-1095: the reconciler dedupes (routeOnce); forward only the routings new this run.
        for (const line of newRoutingLines(rec.stdout)) {
          await tellPlanner(p, state, `reconciler routed a PR to you: ${line}`, ACTION);
        }
      }
      const sweep = await runCli(p, CI_BIN, ['sweep', ...(await boardArgs(p, state))]);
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
          .filter(
            (r) =>
              r.entry?.role === 'executor' &&
              !r.entry.taskId &&
              r.state === 'idle' &&
              !r.inflightTask,
          )
          .map((r) => String(r.entry.name));
    const waiting = (Array.isArray(result.waitingExecutors) ? result.waitingExecutors : []).filter(
      (w: Any) => typeof w?.name === 'string' && typeof w?.taskId === 'string',
    ) as { name: string; taskId: string }[];
    // A task its own executor waits for is not offered to a standing one.
    const tasks = [
      ...new Set([...strings(result.eligibleQueued), ...(result.held ? [] : ingested)]),
    ].filter((t) => !waiting.some((w) => w.taskId === t));
    const wakeStanding = idle.length > 0 && tasks.length > 0;
    if (wakeStanding) {
      await wakeIdleExecutors(p, state, idle, tasks, result.holdLifted === true);
    }
    await wakeWaitingExecutors(p, state, waiting);
    if (wakeStanding || waiting.length > 0) await refreshPane(p, state);
  } finally {
    // AISDLC-1682: a receipt since the last tick, or an overdue message, releases the kept notices.
    await safe(() => flushNotices(p, state, recorder(p, state)));
    state.ticking = false;
    // AISDLC-1488: a reenter request that arrived during this tick runs now, never inside the reconcile pass.
    await drainReenterQueue(p, state);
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
  | { kind: 'reenter'; request: ReenterRequest; text: string }
  | { kind: 'reenter-refused'; reason: string; text: string }
  | { kind: 'unknown'; text: string };

/** AISDLC-1488: the one-line re-entry request the planner sends the dispatch host. */
export const REENTER_SHAPE =
  'reenter <pr|task-id> [--executor-round|--developer-round] [--decision DEC-NNNN] [--note-file <absolute path>]';

/** AISDLC-1488: every message shape the host acts on, named in the reply to an unclassified planner message. */
export const ACCEPTED_SHAPES = [
  'verdict <task-id> ...',
  'landed #<pr>',
  'status ...',
  'planner: <text>',
  REENTER_SHAPE,
].join('; ');

/** A parsed reenter request: `args` are passed to `cli-dispatch reenter` as they are, the target first. */
export interface ReenterRequest {
  target: string;
  args: string[];
  noteFile?: string;
}

const ABSOLUTE_PATH = /^(?:\/|[A-Za-z]:[\\/])/;

/**
 * AISDLC-1488: parse `reenter <pr|task-id> [--executor-round|--developer-round] [--decision DEC-NNNN]
 * [--note-file <absolute path>]`. Any other token, a second round flag, a repeated flag, a malformed value
 * or a second line is refused with the reason; nothing free-text is ever passed on.
 */
export function parseReenter(
  text: string,
): { ok: true; request: ReenterRequest } | { ok: false; reason: string } {
  const refuse = (reason: string) => ({ ok: false as const, reason });
  const line = text.trim();
  if (/[\r\n]/.test(line)) return refuse('the request must be a single line');
  const tokens = line.split(/\s+/).slice(1);
  const raw = tokens.shift();
  if (!raw) return refuse('pass a pull request number or a task id');
  const pr = /^#?(\d+)$/.exec(raw)?.[1];
  const target = pr ?? (TASK_ID.exec(raw)?.[0] === raw ? raw : undefined);
  if (!target) return refuse(`${raw.slice(0, 40)} is not a pull request number or a task id`);
  const args = [target];
  const seen = new Set<string>();
  let noteFile: string | undefined;
  while (tokens.length > 0) {
    const flag = tokens.shift()!;
    const round = flag === '--executor-round' || flag === '--developer-round';
    if (!round && flag !== '--decision' && flag !== '--note-file') {
      return refuse(`unknown argument ${flag.slice(0, 40)}`);
    }
    const key = round ? 'round' : flag;
    if (seen.has(key)) {
      return refuse(
        round ? 'pass one of --executor-round and --developer-round' : `${flag} given twice`,
      );
    }
    seen.add(key);
    if (round) {
      args.push(flag);
      continue;
    }
    const value = tokens.shift();
    if (flag === '--decision') {
      if (!value || !/^DEC-\d+$/.test(value)) return refuse('--decision needs a DEC-NNNN id');
    } else if (!value || !ABSOLUTE_PATH.test(value)) {
      return refuse('--note-file needs an absolute path');
    } else {
      noteFile = value;
    }
    args.push(flag, value);
  }
  return { ok: true, request: { target, args, ...(noteFile ? { noteFile } : {}) } };
}

/** AISDLC-1382: an executor's status line, `<TASK-ID> <outcome>, PR <n>, decisions <ids>`. */
const EXECUTOR_STATUS = new RegExp(
  `^(${WORK_ITEM_ID_SOURCE})\\s+(?:success|failed|failure|parked|blocked|aborted|timeout|iterate-needed)\\b`,
);

/**
 * Classify a message by its text. The sender is recorded for the pane; only a `reenter` request also needs it,
 * since the host runs one only for the roster's planner session (AISDLC-1488).
 */
export function classify(text: string): Classified {
  const planner = PLANNER_ADDRESSED.exec(text);
  if (planner) return { kind: 'planner', text: text.slice(planner[0].length) };
  if (/^reenter(?:\s|$)/.test(text)) {
    const parsed = parseReenter(text);
    return parsed.ok
      ? { kind: 'reenter', request: parsed.request, text }
      : { kind: 'reenter-refused', reason: parsed.reason, text };
  }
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

/** Send one line to a session by name or address; never throws. */
async function replyTo(p: DispatchPorts, state: DispatchState, to: string, text: string) {
  return notify(p, state, to, text);
}

/** AISDLC-1488: true when `sender` is the planner: the configured planner name or a planner entry of the roster. */
export async function isPlannerSender(
  p: DispatchPorts,
  state: DispatchState,
  sender: string,
): Promise<boolean> {
  if (!sender || sender === 'unknown') return false;
  if (sender === state.plannerName) return true;
  // AISDLC-1550: the roster file decides; it does not depend on the size or shape of `status --json`.
  if ((await rosterRole(p.runProcess, state, sender)) === 'planner') return true;
  const status = await currentStatus(p, state);
  return ((status?.rows ?? []) as Any[]).some(
    (r) => r?.entry?.role === 'planner' && r?.entry?.name === sender,
  );
}

/** Exits 0 only when argv[1] is a regular file this process can read. */
export const READABLE_SCRIPT =
  "const fs=require('fs');const f=process.argv[1];if(!fs.statSync(f).isFile())process.exit(1);fs.accessSync(f,fs.constants.R_OK)";

async function readable(p: DispatchPorts, file: string): Promise<boolean> {
  const r = await safe(() => p.runProcess({ command: NODE, args: ['-e', READABLE_SCRIPT, file] }));
  const v = (r.value ?? {}) as Any;
  return r.ok && (v.exitCode ?? v.status ?? v.code ?? 0) === 0;
}

/** AISDLC-1518: the CLI's refusal when a reconcile pass still held the lock after its bounded wait. */
const LOCK_HELD_RE = /reconcile pass still holds/;

/**
 * Run one accepted reenter request now, holding the tick off, and reply to the sender with the outcome.
 * Returns true, replying nothing, when a reconcile pass still held the lock after the CLI's bounded wait:
 * the caller keeps the request queued for the next tick, so the sender gets one final result line.
 */
async function runReenter(
  p: DispatchPorts,
  state: DispatchState,
  sender: string,
  request: ReenterRequest,
): Promise<boolean> {
  state.ticking = true;
  try {
    p.binDir = await readBinDir(p.runProcess, state.boardDir, state.projectDir);
    const r = await runCli(p, DISPATCH_BIN, [
      'reenter',
      ...request.args,
      ...(await boardArgs(p, state)),
      ...workDirArgs(state),
    ]);
    if (!r.ok && LOCK_HELD_RE.test(r.stderr)) {
      note(state, `reenter ${request.target} for ${sender} waits for the reconcile lock`);
      return true;
    }
    const last = r.stdout.trim().split('\n').filter(Boolean).pop() ?? '';
    const err = r.stderr.trim();
    const rejected = r.rejected !== undefined;
    const outcome = r.ok
      ? `${last || 'no output'}${err ? ` (${err.split('\n')[0]})` : ''}`
      : rejected
        ? `${describeRunEnd(r).ended}; check the PR's landing record or \`cli-hierarchy status\``
        : err || last || describeRunEnd(r).ended;
    const verb = r.ok ? 'ran' : rejected ? 'did not report' : 'failed';
    await replyTo(p, state, sender, `reenter ${request.target} ${verb}: ${outcome}`.slice(0, 800));
    note(state, `reenter ${request.target} for ${sender}: ${verb}`);
    return false;
  } finally {
    state.ticking = false;
  }
}

async function saveReenterQueue(
  p: DispatchPorts,
  state: DispatchState,
  queue: QueuedReenter[],
): Promise<void> {
  state.reenters = queue;
  await safe(() => p.storeSet(REENTER_QUEUE_KEY, queue));
}

/** The queued reenter requests, oldest first; an unreadable store value is an empty queue. */
export async function loadReenterQueue(p: DispatchPorts): Promise<QueuedReenter[]> {
  const v = (await safe(() => p.storeGet(REENTER_QUEUE_KEY))).value;
  return Array.isArray(v) ? (v as QueuedReenter[]) : [];
}

/**
 * Run the reenter requests that waited for a tick to end, or that a reload left in the store (AISDLC-1498).
 * The request leaves the store before it runs, so a crash mid-run never repeats it.
 */
export async function drainReenterQueue(p: DispatchPorts, state: DispatchState): Promise<void> {
  for (;;) {
    if (state.ticking) return;
    const queue = await loadReenterQueue(p);
    // A tick or another drain may have started while the store was read.
    state.reenters = queue;
    if (state.ticking || queue.length === 0) return;
    state.ticking = true;
    const [next, ...rest] = queue;
    await saveReenterQueue(p, state, rest);
    // AISDLC-1517: the sender is checked again against this host's own roster before anything runs; an entry
    // whose sender is not its planner is dropped and reported once to the host's own planner, never to the sender.
    if (!(await isPlannerSender(p, state, next!.sender))) {
      state.ticking = false;
      note(state, `queued reenter ${next!.request.target} from ${next!.sender} dropped`);
      await tellPlanner(
        p,
        state,
        `dropped a queued reenter ${next!.request.target} from ${next!.sender}: that sender is not this roster's planner (${await plannerTarget(p, state)}); nothing ran`,
        ACTION,
      );
      continue;
    }
    if (await runReenter(p, state, next!.sender, next!.request)) {
      // AISDLC-1518: the lock is still held; keep the request first in line for the next tick, never drop it.
      await saveReenterQueue(p, state, [next!, ...(await loadReenterQueue(p))]);
      return;
    }
  }
}

/**
 * AISDLC-1517: reenter requests stored under the old shared key (one key for every project on the machine) are
 * not run: the host cannot tell whose they are. They are removed, and its own planner is told once.
 */
export async function dropLegacyReenterQueue(
  p: DispatchPorts,
  state: DispatchState,
): Promise<void> {
  if (!p.legacyReenterGet || !p.legacyReenterClear) return;
  const v = (await safe(() => p.legacyReenterGet!())).value;
  if (!Array.isArray(v) || v.length === 0) return;
  await safe(() => p.legacyReenterClear!());
  const what = (v as QueuedReenter[])
    .map((q) => `reenter ${q?.request?.target ?? '?'} from ${q?.sender ?? '?'}`)
    .join(', ');
  note(state, `dropped ${v.length} reenter(s) from the old shared queue`);
  await tellPlanner(
    p,
    state,
    `dropped ${v.length} queued reenter(s) found under the old shared store key (${what}); nothing ran. Send them again if they are still wanted`,
    ACTION,
  );
}

/**
 * AISDLC-1488: act on a `reenter` request. Only the planner session may send one; a request from anyone else,
 * a malformed one or an unreadable `--note-file` is refused back to the sender. During a tick the request
 * waits for the tick to end, so it never runs inside a reconcile pass.
 */
async function handleReenter(
  p: DispatchPorts,
  state: DispatchState,
  sender: string,
  c: Extract<Classified, { kind: 'reenter' | 'reenter-refused' }>,
): Promise<void> {
  const refuse = async (reason: string) => {
    await replyTo(p, state, sender, `reenter refused: ${reason}. Accepted: ${REENTER_SHAPE}`);
    note(state, `reenter from ${sender} refused`);
  };
  if (!(await isPlannerSender(p, state, sender))) {
    return refuse(
      `only the planner session (${await plannerTarget(p, state)}) may send it, not ${sender}`,
    );
  }
  if (c.kind === 'reenter-refused') return refuse(c.reason);
  const { request } = c;
  if (request.noteFile && !(await readable(p, request.noteFile))) {
    return refuse(`--note-file ${request.noteFile} is not a readable file`);
  }
  if (state.ticking) {
    const queue = await loadReenterQueue(p);
    await saveReenterQueue(p, state, [...queue, { sender, request, at: new Date().toISOString() }]);
    note(state, `reenter ${request.target} for ${sender} waits for the tick`);
    await replyTo(p, state, sender, `reenter ${request.target} queued behind the running tick`);
    return;
  }
  if (await runReenter(p, state, sender, request)) {
    const queue = await loadReenterQueue(p);
    await saveReenterQueue(p, state, [...queue, { sender, request, at: new Date().toISOString() }]);
    await replyTo(
      p,
      state,
      sender,
      `reenter ${request.target} queued: a reconcile pass holds the lock; it runs on the next tick`,
    );
  }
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
      await tellPlanner(p, state, `from ${sender}: ${c.text}`, ACTION);
      note(state, `forwarded ${sender} message to ${await plannerTarget(p, state)}`);
      break;
    case 'verdict': {
      const r = await runCli(p, DISPATCH_BIN, [
        'collect-verdicts',
        '--include-failed',
        'true',
        ...(await boardArgs(p, state)),
      ]);
      note(state, `verdict ${c.taskId} from ${sender}${r.ok ? '' : ' (collect failed)'}`);
      // The tick is the policy applier for verdicts (clear, unblocking playbook); run it now, not at the next timer.
      await tick(p, state);
      return 'hierarchy:verdict';
    }
    case 'landed': {
      const r = await runCli(p, DISPATCH_BIN, [
        'reconcile',
        '--pr',
        c.pr,
        ...(await boardArgs(p, state)),
      ]);
      note(state, `PR #${c.pr} landed${r.ok ? '' : ' (reconcile failed)'}`);
      break;
    }
    case 'status':
      note(state, `status from ${sender}: ${c.text.slice(0, 80)}`);
      break;
    case 'reenter':
    case 'reenter-refused':
      await handleReenter(p, state, sender, c);
      break;
    default: {
      // AISDLC-1831: the planner is not asked to answer its own message. The AISDLC-1488 reply tells it that
      // nothing ran and what the host would have run; only a reply that fails leaves a file.
      if (await isPlannerSender(p, state, sender)) {
        const outcome = await replyTo(
          p,
          state,
          sender,
          `not acted on: the dispatch host runs only these message shapes: ${ACCEPTED_SHAPES}`,
        );
        if (outcome !== 'refused') {
          note(state, `unclassified message from ${sender} not acted on`);
          break;
        }
      }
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
  // AISDLC-1704: a refused store write loses the kept pane, never the clear.
  await safe(() => p.storeSet(BOARD_KEY, state.pane), 'p.storeSet');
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
    storeGet: (k) => $.store.get(hierarchyKey(state.project, k)),
    storeSet: (k, v) => $.store.set(hierarchyKey(state.project, k), v),
    runCommand: (a) => $.command.run(a),
    runProcess: (a) => $.process.run([a.command, ...a.args]),
    send: (a) => $.session.send(a),
    uiOpen: (a) => $.ui.open(a),
  };
  if (!state.enabled) return next(e);
  // A failure here must never prompt the model: consume the message and let the next tick show the state.
  const raw = String(e?.text ?? '');
  return handleMessage(p, state, raw).then(
    (consumed) => ({ consumed }),
    async (err: unknown) => {
      await reportHandlerError(p, state, raw, err);
      return { consumed: 'hierarchy:error' };
    },
  );
}

/**
 * AISDLC-1498: a handler that threw still owes the sender one reply and the planner an escalation file.
 * Never throws: the message is consumed either way.
 */
export async function reportHandlerError(
  p: DispatchPorts,
  state: DispatchState,
  raw: string,
  err: unknown,
): Promise<void> {
  const reason = (err instanceof Error ? err.message : String(err)).split('\n')[0]!.slice(0, 300);
  try {
    const sender = senderOf(raw) || 'unknown';
    const text = stripSenderPrefix(innerText(raw), sender);
    const c = classify(text);
    const label =
      c.kind === 'reenter'
        ? `reenter ${c.request.target}`
        : c.kind === 'reenter-refused'
          ? 'reenter'
          : 'message';
    await escalate(
      p,
      state,
      TASK_ID.exec(text)?.[0] ?? 'UNKNOWN',
      `${label} from ${sender} failed in the dispatch host: ${reason}`,
    );
    if (sender !== 'unknown') await replyTo(p, state, sender, `${label} failed: ${reason}`);
  } catch {
    // nothing left to report to
  }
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
    storeGet: (k) => $.store.get(hierarchyKey(state.project, k)),
    storeSet: (k, v) => $.store.set(hierarchyKey(state.project, k), v),
    runCommand: (a) => $.command.run(a),
    runProcess: (a) => $.process.run([a.command, ...a.args]),
    send: (a) => $.session.send(a),
    uiOpen: (a) => $.ui.open(a),
  };
  if ((await readMeasure(p, undefined, e)) >= (state.rotateAt ?? DISPATCH_ROTATE_AT_TOKENS))
    await rotateHost(p, state);
  return next(e);
}
