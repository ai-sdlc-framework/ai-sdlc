// RFC-0058 phase 1 (AISDLC-1034): the hierarchy hooks module, executor role only.
// Registered through hooks/hooks.json `modules`. All hooks register from register() (the host refuses on() later);
// the session.start gate arms a role, and without one the forwarders pass events through.
// `$` is only ever spelled `$.noun.verb(...)` here (the validator refuses anything else).
import {
  LEGACY_LOG_KEY,
  LEGACY_REENTER_QUEUE_KEY,
  PRIMITIVES,
  ROTATION_KEY,
  exists,
  hierarchyKey,
  guard,
  log,
  pickRole,
  executorSessionMeasure,
  executorSessionReceive,
  executorTurnComplete,
  executorTurnStart,
  resumeAfterClear,
  resolveProject,
  resolveRotateAt,
  ROTATE_AT_TOKENS,
  safe,
  setSwallowSink,
  startPinnedTask,
  VERSION_FLOOR,
  writeReceipt,
  writeWatchdogReceipt,
} from './executor.ts';
import type { ExecutorState, Ports } from './executor.ts';
import {
  DEFAULT_TICK_MS,
  DISPATCH_PRIMITIVES,
  DISPATCH_ROTATE_AT_TOKENS,
  BOARD_KEY,
  newDispatchState,
  attempt,
  refreshPaneBounded,
  dispatchSessionMeasure,
  dispatchSessionReceive,
  dispatchUiRender,
  tick,
  drainReenterQueue,
  dropLegacyReenterQueue,
  recordReceivedSender,
  writeModuleHealth,
} from './dispatch.ts';
import type { DispatchPorts, DispatchState } from './dispatch.ts';
import {
  plannerPromptSubmit,
  plannerSessionMeasure,
  plannerSessionReceive,
  plannerTurnComplete,
  plannerTurnStart,
  PLANNER_ROTATE_AT_TOKENS,
} from './planner.ts';
import type { PlannerState } from './planner.ts';
import { tierNotices } from './tier-notices.ts';

type Any = any;

interface Router {
  current: string;
  executor: ExecutorState;
  dispatch: DispatchState;
  planner: PlannerState;
  sessionName: string;
  boardDir: string | undefined;
  projectDir: string | undefined;
  /** AISDLC-1517: the roster's project; scopes every plugin-store key of the three roles. */
  project: string;
  /** OQ-4: module chain lines seen before session.start; `chainLog` takes over once the role is armed. */
  chain: string[];
  chainLog: ((line: string) => Promise<void>) | undefined;
}

// The validator follows `$` only into functions declared at the top of the file or imported from the
// module's own files, so the forwarders are plain top-level functions that call each role's handler
// by name. They are the one place that decides which role receives an event.
async function onReceive(r: Router, $: Any, e: Any, next: Any): Promise<Any> {
  // AISDLC-1080: keep the return address of every inbound message so a reply to it can be sent.
  if (r.current && r.sessionName)
    await recordReceivedSender(
      (a) => $.process.run([a.command, ...a.args]),
      r.boardDir,
      r.sessionName,
      String(e?.text ?? ''),
      r.projectDir,
    );
  let result: Any;
  if (r.current === 'operator-dispatch')
    result = await dispatchSessionReceive(r.dispatch, $, e, next);
  else if (r.current === 'planner') result = await plannerSessionReceive(r.planner, $, e, next);
  else if (r.current === 'executor') result = await executorSessionReceive(r.executor, $, e, next);
  else return next(e);
  // AISDLC-1464: the delivery receipt `cli-hierarchy status` sets beside the sender's last send.
  // AISDLC-1498: the dispatch session writes one too, for a message from any sender (the planner's reenter).
  if (r.sessionName)
    await writeReceipt(
      (a) => $.process.run([a.command, ...a.args]),
      { boardDir: r.boardDir, projectDir: r.projectDir },
      r.sessionName,
      String(e?.text ?? ''),
      result,
      r.current === 'operator-dispatch',
    );
  // AISDLC-1753: a tier notice that reached the model is acknowledged.
  const heard = String(e?.text ?? '');
  if (r.current === 'planner' && heard.includes('Decision DEC-') && !result?.consumed)
    await tierNotices(
      (a) => $.process.run([a.command, ...a.args]),
      { boardDir: r.boardDir, projectDir: r.projectDir },
      heard,
      '',
    );
  // AISDLC-1525: the receipt of a gap watchdog report, for the message id it carries.
  if (r.current === 'planner' && r.sessionName)
    await writeWatchdogReceipt(
      (a) => $.process.run([a.command, ...a.args]),
      { boardDir: r.boardDir, projectDir: r.projectDir },
      r.sessionName,
      String(e?.text ?? ''),
      result,
    );
  return result;
}
// RFC-0058 OQ-4: the chain is logged, never refused (user tier). The host reports only the modules it
// judges through this hook, which are those registered after this one.
async function onPluginRegister(r: Router, e: Any, next: Any): Promise<Any> {
  const line = `module registered name=${String(e?.name)} tier=${String(e?.tier)}`;
  if (r.chainLog) await r.chainLog(line);
  else r.chain.push(line);
  return next(e);
}
function onPromptSubmit(r: Router, $: Any, e: Any, next: Any): Any {
  return r.current === 'planner' ? plannerPromptSubmit(r.planner, $, e, next) : next(e);
}
function onTurnStart(r: Router, $: Any, e: Any, next: Any): Any {
  if (r.current === 'planner') return plannerTurnStart(r.planner, $, e, next);
  if (r.current === 'executor') return executorTurnStart(r.executor, $, e, next);
  return next(e);
}
function onTurnComplete(r: Router, $: Any, e: Any, next: Any): Any {
  if (r.current === 'planner') return plannerTurnComplete(r.planner, $, e, next);
  if (r.current === 'executor') return executorTurnComplete(r.executor, $, e, next);
  return next(e);
}
function onRender(r: Router, $: Any, e: Any, next: Any): Any {
  return r.dispatch.enabled ? dispatchUiRender(r.dispatch, $, e, next) : next(e);
}
function onMeasure(r: Router, $: Any, e: Any, next: Any): Any {
  if (r.current === 'operator-dispatch') return dispatchSessionMeasure(r.dispatch, $, e, next);
  if (r.current === 'planner') return plannerSessionMeasure(r.planner, $, e, next);
  if (r.current === 'executor') return executorSessionMeasure(r.executor, $, e, next);
  return next(e);
}

export const register = (on: Any, options?: Any): void => {
  // Each event is registered once per module (the validator is static and refuses a duplicate).
  const router: Router = {
    current: '',
    executor: { pendingRotate: false, lastReply: '' },
    dispatch: newDispatchState(options),
    planner: {
      pendingRotate: false,
      lastReply: '',
      name: 'planner',
      inTurn: false,
    },
    sessionName: '',
    boardDir: options?.boardDir,
    projectDir: undefined,
    project: '',
    chain: [],
    chainLog: undefined,
  };
  const state = router.executor;
  const dispatch = router.dispatch;
  const planner = router.planner;
  // The host refuses any on() after register() returned (AISDLC-1081), so every hook is registered here,
  // once. The forwarders pass the event through while router.current is empty (no role armed).
  on('plugin.register', ($: Any, e: Any, next: Any) => onPluginRegister(router, e, next));
  on('session.receive', ($: Any, e: Any, next: Any) => onReceive(router, $, e, next));
  on('prompt.submit', ($: Any, e: Any, next: Any) => onPromptSubmit(router, $, e, next));
  on('turn.start', ($: Any, e: Any, next: Any) => onTurnStart(router, $, e, next));
  on('turn.complete', ($: Any, e: Any, next: Any) => onTurnComplete(router, $, e, next));
  on('session.measure', ($: Any, e: Any, next: Any) => onMeasure(router, $, e, next));
  on('ui.render', ($: Any, e: Any, next: Any) => onRender(router, $, e, next));
  on('session.start', async ($: Any, e: Any, next: Any) => {
    // AISDLC-1124: a subagent's session.start is never an executor start.
    if (e?.agentId) return next(e);
    const role = pickRole([
      (await safe(() => $.env.get('HIERARCHY_ROLE'))).value,
      (await safe(() => $.env.get('AI_SDLC_HIERARCHY_ROLE'))).value,
      options?.role,
    ]);
    // A session with no role has no roster and so no project: it owns no hierarchy key to clear or write.
    if (!role) return next(e);
    // AISDLC-1704: nothing reads the unscoped log any more, and it can fill the store.
    await safe(() => $.store.delete(LEGACY_LOG_KEY), '$.store.delete');
    state.clearFailed = false;
    planner.clearFailed = false;
    // AISDLC-1061: the name keys the heartbeat file `cli-hierarchy status`, `up` and `doctor` read.
    const named = (await safe(() => $.env.get('AI_SDLC_HIERARCHY_SESSION'))).value;
    const sessionName = typeof named === 'string' && named ? named : role;
    router.sessionName = sessionName;
    const projectEnv = (await safe(() => $.env.get('CLAUDE_PROJECT_DIR'))).value;
    router.projectDir = typeof projectEnv === 'string' && projectEnv ? projectEnv : undefined;
    dispatch.projectDir = router.projectDir;
    // AISDLC-1517: the plugin store is one file per plugin for the whole machine; every key carries the
    // roster's project so a session of another project never reads, runs or clears this one's state.
    router.project = await resolveProject(
      (a) => $.process.run([a.command, ...a.args]),
      options?.boardDir,
      router.projectDir,
      sessionName,
    );
    state.project = router.project;
    dispatch.project = router.project;
    planner.project = router.project;
    const p: Ports = {
      storeGet: (k) => $.store.get(hierarchyKey(router.project, k)),
      storeSet: (k, v) => $.store.set(hierarchyKey(router.project, k), v),
      runCommand: (a) => $.command.run(a),
      compact: (a) => $.session.compact(a),
      submit: (a) => $.prompt.submit(a),
      runProcess: (a) => $.process.run([a.command, ...a.args]),
    };
    // AISDLC-1082: every failure `safe()` swallows lands in the project's `log` key with the primitive and the text.
    setSwallowSink((line) => log(p, line));
    // A record carried by a rotation whose new session never reached a hook is stale: clear it here so it
    // cannot start an executor in an unrelated session. A live post-clear resume runs from the turn hooks.
    // AISDLC-1159: keep it when the role NAMED IN THE RECORD still awaits its resume (a planner record is
    // not wiped because the executor state holds no pending resume).
    const record = (await safe(() => p.storeGet(ROTATION_KEY))).value as Any;
    const awaiting = record?.role === 'planner' ? planner.resumePending : state.resumePending;
    if (!awaiting) await safe(() => p.storeSet(ROTATION_KEY, null));

    const version = (await safe(() => $.session.version())).value;
    const versionText = typeof version === 'string' ? version : '';
    const health = (h: { state: 'loaded' | 'refused'; reason?: string }): Promise<void> =>
      writeModuleHealth(
        (a) => $.process.run([a.command, ...a.args]),
        options?.boardDir,
        sessionName,
        { ...h, ...(versionText ? { version: versionText } : {}) },
        (k, v) => $.store.set(hierarchyKey(router.project, k), v),
        router.projectDir,
      );
    // OQ-5: the validator refuses `typeof $.noun.verb`, so each primitive is probed by one call whose
    // argument is a bare string, never an object with fields: a typed boundary rejects it before any
    // action (no compaction, no blank turn), and only an absent primitive counts as missing. A host that
    // does not validate would see no `text` / `instructions` field to act on. `session.measure` is an
    // event; its read-only pull-side twin `$.session.usage` stands in for it.
    const present: Record<string, boolean> =
      role === 'operator-dispatch'
        ? {
            'clock.every': await exists(() => $.clock.every('probe'), 'every'),
            'process.run': await exists(() => $.process.run('probe'), 'run'),
            'session.send': await exists(() => $.session.send('probe'), 'send'),
            'ui.open': await exists(() => $.ui.open('probe'), 'open'),
            'session.measure': await exists(() => $.session.usage(), 'usage'),
            // AISDLC-1533: the KPI episode wake; the only prompt this role submits.
            'prompt.submit': await exists(() => $.prompt.submit('probe'), 'submit'),
          }
        : {
            'prompt.submit': await exists(() => $.prompt.submit('probe'), 'submit'),
            'command.run': await exists(() => $.command.run('probe'), 'run'),
            'session.compact': await exists(() => $.session.compact('probe'), 'compact'),
            'session.measure': await exists(() => $.session.usage(), 'usage'),
            'session.send': await exists(() => $.session.send('probe'), 'send'),
            // AISDLC-1082: the heartbeat write depends on it; the host takes an argv list, not { command, args }.
            'process.run': await exists(() => $.process.run('probe'), 'run'),
          };
    const miss = guard(
      version,
      present,
      role === 'operator-dispatch' ? DISPATCH_PRIMITIVES : undefined,
    );
    if (miss) {
      await log(p, miss);
      await health({ state: 'refused', reason: miss });
      return next(e);
    }

    // OQ-4: informational only, never authority.
    const identity = (await safe(() => $.session.identity())).value;
    // The guards that passed above: the version floor and each probed primitive.
    const guards = role === 'operator-dispatch' ? DISPATCH_PRIMITIVES : PRIMITIVES;
    await log(
      p,
      `role=${role} tier=${identity ? 'managed' : 'user'} identity=${identity ? JSON.stringify(identity) : 'none'} guards=version>=${VERSION_FLOOR},${guards.join(',')}`,
    );
    for (const line of router.chain.splice(0)) await log(p, line);
    router.chainLog = (line) => log(p, line);
    // AISDLC-1163: the configured threshold, resolved once; the role constant is the per-role fallback.
    const fallbackAt =
      role === 'operator-dispatch'
        ? DISPATCH_ROTATE_AT_TOKENS
        : role === 'planner'
          ? PLANNER_ROTATE_AT_TOKENS
          : ROTATE_AT_TOKENS;
    const rotateAt = await resolveRotateAt(p.runProcess, options?.boardDir, role, fallbackAt);
    await log(p, `rotation threshold role=${role} tokens=${rotateAt}`);
    if (role === 'operator-dispatch') dispatch.rotateAt = rotateAt;
    else if (role === 'planner') planner.rotateAt = rotateAt;
    else state.rotateAt = rotateAt;
    if (role === 'operator-dispatch') {
      // AISDLC-1035: the loop is code. AISDLC-1533: the only prompt the module submits is a KPI episode wake.
      router.current = 'operator-dispatch';
      dispatch.enabled = true;
      dispatch.sessionName = sessionName;
      if (versionText) dispatch.hostVersion = versionText;
      await health({ state: 'loaded' });
      const tickMs = Number(options?.tickMs) > 0 ? Number(options.tickMs) : DEFAULT_TICK_MS;
      const dp: DispatchPorts = {
        storeGet: (k) => $.store.get(hierarchyKey(router.project, k)),
        storeSet: (k, v) => $.store.set(hierarchyKey(router.project, k), v),
        runCommand: (a) => $.command.run(a),
        runProcess: (a) => $.process.run([a.command, ...a.args]),
        send: (a) => $.session.send(a),
        submit: (a) => $.prompt.submit(a),
        uiOpen: (a) => $.ui.open(a),
        legacyReenterGet: () => $.store.get(LEGACY_REENTER_QUEUE_KEY),
        legacyReenterClear: () => $.store.set(LEGACY_REENTER_QUEUE_KEY, null),
      };
      // AISDLC-1064: the tick is the function, the pane is a view. Register the timer before any UI or
      // status call, log every step, and never await a primitive that can hang on the registration path.
      let firstTick = true;
      const run = async (): Promise<void> => {
        if (firstTick) {
          firstTick = false;
          await log(p, `first tick ran at ${new Date().toISOString()}`);
        }
        await tick(dp, dispatch);
      };
      // Host signature (the engine's `every: (ms, fn)`, which throws "takes a function" for a non-function
      // second argument): `$.clock.every(ms, fn)`. The old `{ ms, run }` object was rejected.
      const timer = await attempt(() => $.clock.every(tickMs, run));
      await log(
        p,
        timer === 'ok' ? `tick registered every ${tickMs}` : `tick registration failed ${timer}`,
      );
      // A rotation keeps the last pane in $.store; show it until the first tick replaces it.
      const kept = (await safe(() => dp.storeGet(BOARD_KEY))).value as string[] | undefined;
      if (Array.isArray(kept)) dispatch.pane = kept;
      // Fire and log: a UI open or a status call that never settles must not block the registration path.
      void attempt(() => $.ui.open({ id: 'board', title: 'Dispatch board' })).then((r) =>
        log(p, r === 'ok' ? 'ui.open ok' : `ui.open failed ${r}`),
      );
      void refreshPaneBounded(dp, dispatch).then((r) =>
        log(p, r === 'ok' ? 'refreshPane ok' : `refreshPane failed ${r}`),
      );
      // AISDLC-1498: a reenter request a reload left queued runs now, and its sender gets the result.
      void attempt(() =>
        dropLegacyReenterQueue(dp, dispatch).then(() => drainReenterQueue(dp, dispatch)),
      );
      // The first tick runs at once so the board is read within seconds of `up`.
      if (timer === 'ok') void attempt(run);
      return next(e);
    }
    // AISDLC-1466: the absolute `cli-hierarchy.mjs` and board are resolved on the first `handoff` call
    // (resolveHandoffTarget), from the same resolver as the rotation log; never a repo-relative bin.
    if (role === 'planner') {
      await health({ state: 'loaded' });
      // The roster name keys the stored last reply; the launcher sets it, the role is the fallback.
      planner.name = typeof named === 'string' && named ? named : 'planner';
      if (options?.boardDir) planner.boardDir = options.boardDir;
      planner.projectDir = router.projectDir;
      router.current = 'planner';
      planner.enabled = true;
      if (planner.resumePending) await resumeAfterClear(p, planner);
      await log(p, 'registered role=planner');
      return next(e);
    }
    if (role !== 'executor') return next(e);
    await health({ state: 'loaded' });
    router.current = 'executor';
    state.name = typeof named === 'string' && named ? named : 'executor';
    state.enabled = true;
    if (options?.boardDir) state.boardDir = options.boardDir;
    state.projectDir = router.projectDir;
    // INTERIM: if a host fires session.start after a mod-run clear, resume from here as well.
    if (state.resumePending) await resumeAfterClear(p, state);
    await log(p, 'registered role=executor');
    // RFC-0059: a spawned executor serves exactly one task; start at once, no wake to wait for.
    const pinned = (await safe(() => $.env.get('AI_SDLC_EXECUTOR_TASK'))).value;
    if (typeof pinned === 'string' && pinned && !state.resumePending) {
      const launched = (await safe(() => $.env.get('AI_SDLC_HIERARCHY_LAUNCH_PROMPT'))).value;
      await startPinnedTask(p, state, pinned, launched === '1');
    }
    return next(e);
  });
};
