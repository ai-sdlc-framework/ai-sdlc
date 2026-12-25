// RFC-0058 phase 3 (AISDLC-1036): the planner role of the hierarchy hooks module.
// Same constraints as executor.ts: `$` is only ever spelled `$.noun.verb(...)` at the call site, so each
// handler builds a `Ports` object of closures and every function here takes the ports, never `$`.
import {
  CONTROL_WORD,
  DISPATCH_NAME,
  STATUS_NOISE,
  beginRotation,
  hierarchyKey,
  innerText,
  log,
  operatorQuestionPending,
  readMeasure,
  recognisedTokens,
  refusedControl,
  rotationOnMeasure,
  rotationTurnEnd,
  resumeAfterClear,
  safe,
  senderOf,
} from './executor.ts';
import type { ExecutorState, Ports, RotationPlan } from './executor.ts';
import { NOTICES_PER_TURN, tierNotices } from './tier-notices.ts';

type Any = any;

/** Context size, in tokens, at which the planner rotates (OQ-1). */
export const PLANNER_ROTATE_AT_TOKENS = 150_000;
export const PLANNER_RESUME_COMMAND = 'ai-sdlc:planner';
/**
 * The handoff turn the module submits before a rotation clear (AISDLC-1159). It mirrors steps 1-2 of the
 * Handoff routine in `ai-sdlc-plugin/commands/planner.md`; the text lives here only. AISDLC-1466: it is
 * enrichment only; the module then runs `handoff write` itself and clears, whatever this turn did.
 */
export const HANDOFF_PROMPT =
  'Handoff routine (context rotation; the module writes the handoff and clears after this turn, or ' +
  'after 5 minutes): run ' +
  '`node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" handoff write --role planner --board-dir "$BOARD_DIR"`, then ' +
  'rewrite the ONE `## RESUME HERE` block at the end of that file, outside the markers (replace it, never ' +
  'add a second). It must name: open ' +
  'rulings; owed items; pending operator asks, with the absolute path of every draft in the scratchpad; the ' +
  'next free task id and decision id; scheduled jobs; and what each peer waits on. Reply with the file ' +
  'path only.';

export const PLANNER_PLAN: RotationPlan = {
  role: 'planner',
  resume: PLANNER_RESUME_COMMAND,
  prompt: HANDOFF_PROMPT,
  rotateAt: PLANNER_ROTATE_AT_TOKENS,
  summary:
    'Summarise for the hierarchy planner: its role (planner), the board directory, the open ' +
    'briefs and rulings, and that its next step is /ai-sdlc:planner followed by handoff read.',
  replyAsArgs: true,
  pinHandoffPath: true,
};

/** `$.store` key of a session's last reply, under its roster name; replaces LAST_MESSAGE.md (AISDLC-914). */
export const lastReplyKey = (name: string): string => `last-reply/${name}`;

/** `$.store` key of a session's rotate-pending flag, read by `cli-hierarchy status`. */
export const rotatePendingKey = (name: string): string => `rotate-pending/${name}`;

/**
 * Prints `{"reply":"<text>"}`: the text blocks of the newest assistant record in the session transcript
 * (`<config dir>/projects/<cwd with non-alphanumerics as "-">/<sessionId>.jsonl`, the layout
 * `pipeline-cli/src/hierarchy/context-size.ts` reads), seeking from the file end. argv: sessionId or "".
 * A module has no fs, so this runs through `process.run`; it falls back to the newest transcript.
 */
export const TRANSCRIPT_REPLY_SCRIPT =
  "const fs=require('fs'),p=require('path'),os=require('os');let reply='';try{const base=process.env.CLAUDE_CONFIG_DIR||p.join(os.homedir(),'.claude');const dir=p.join(base,'projects',process.cwd().replace(/[^A-Za-z0-9]/g,'-'));let f=process.argv[1]?p.join(dir,process.argv[1]+'.jsonl'):'';if(!f||!fs.existsSync(f)){let best=0;for(const n of fs.readdirSync(dir)){if(!n.endsWith('.jsonl'))continue;const m=fs.statSync(p.join(dir,n)).mtimeMs;if(m>best){best=m;f=p.join(dir,n)}}}const fd=fs.openSync(f,'r');const size=fs.fstatSync(fd).size;for(const win of [1048576,16777216,134217728]){const len=Math.min(size,win);const buf=Buffer.alloc(len);fs.readSync(fd,buf,0,len,size-len);const lines=buf.toString('utf8').split('\\n');for(let i=lines.length-1;i>=0&&!reply;i--){if(!lines[i].includes('\"assistant\"'))continue;try{const r=JSON.parse(lines[i]);const c=r.message&&r.message.content;if(r.type!=='assistant'&&!(r.message&&r.message.role==='assistant'))continue;const t=Array.isArray(c)?c.filter(b=>b&&b.type==='text').map(b=>b.text).join('\\n'):(typeof c==='string'?c:'');if(t.trim())reply=t}catch(e){}}if(reply||len>=size)break}}catch(e){}console.log(JSON.stringify({reply}))";

/** The last assistant text of the live transcript, '' when it cannot be read (AISDLC-1159). */
export async function readTranscriptReply(p: Ports, e: Any): Promise<string> {
  if (!p.runProcess) return '';
  const id = typeof e?.sessionId === 'string' ? e.sessionId : '';
  const r = await safe(() =>
    p.runProcess!({ command: 'node', args: ['-e', TRANSCRIPT_REPLY_SCRIPT, id] }),
  );
  const out = String(((r.value ?? {}) as Any).stdout ?? '');
  try {
    const reply = JSON.parse(out.trim().split('\n').pop() ?? '').reply;
    return typeof reply === 'string' ? reply : '';
  } catch {
    return '';
  }
}

/**
 * A planner turn with no turn.complete for this long is presumed lost, unless an operator question is
 * pending; either way the rotation still submits the handoff prompt first.
 */
export const PLANNER_TURN_STALE_MS = 30 * 60 * 1000;

export interface PlannerState extends ExecutorState {
  /** Roster name of this session (the launcher's `AI_SDLC_HIERARCHY_SESSION`), else the role. */
  name: string;
  /** A main-thread turn is running: rotation waits for its `turn.complete`. */
  inTurn: boolean;
  /** Epoch ms of the last main-thread turn.start; a turn older than PLANNER_TURN_STALE_MS no longer defers rotation. */
  turnStartedAt?: number;
  /** AISDLC-1575: {@link rotatePlanner} is running; a second trigger is ignored. */
  plannerRotating?: boolean;
  /** Id of the live session, from the last turn event; names the transcript the reply is read from. */
  sessionId?: string;
}

/**
 * True while a main-thread turn is believed to run. Past PLANNER_TURN_STALE_MS a lost turn.complete is
 * presumed, unless an operator question is still unanswered (AISDLC-1448): that turn is waiting, not lost.
 */
async function turnRunning(p: Ports, state: PlannerState): Promise<boolean> {
  if (!state.inTurn) return false;
  if (Date.now() - (state.turnStartedAt ?? 0) <= PLANNER_TURN_STALE_MS) return true;
  if (await operatorQuestionPending(p, state, 'planner')) return true;
  state.inTurn = false;
  return false;
}

/** Defer the rotation to the turn end: print and log one operator line, flag it for `cli-hierarchy status`. */
async function scheduleRotation(p: Ports, state: PlannerState, line: string): Promise<void> {
  if (state.pendingRotate) return;
  state.pendingRotate = true;
  await log(p, line);
  await safe(() =>
    p.storeSet(rotatePendingKey(state.name), { pending: true, at: new Date().toISOString() }),
  );
}

/** Read back the stored last reply if memory lost it, so the gated clear carries it. */
async function restoreLastReply(p: Ports, state: PlannerState): Promise<void> {
  if (state.lastReply) return;
  const stored = (await safe(() => p.storeGet(lastReplyKey(state.name)))).value;
  if (typeof stored === 'string') state.lastReply = stored;
}

/**
 * Start the planner's rotation (AISDLC-1466): the best-effort handoff prompt first, idle or not; the
 * clear follows the code-run `handoff write`.
 */
export async function rotatePlanner(
  p: Ports,
  state: PlannerState,
  plan: RotationPlan = PLANNER_PLAN,
): Promise<void> {
  // AISDLC-1575: a rotation in progress is not started again. The flag is set before any await: the
  // measure, turn-end and receive handlers fire within milliseconds of each other.
  if (state.handoffTurnPending || state.plannerRotating) {
    await log(
      p,
      `planner: rotation already ${state.handoffTurnPending ? 'in progress' : 'starting'}; this trigger is ignored`,
    );
    if (state.handoffTurnPending) await beginRotation(p, state, plan);
    return;
  }
  state.plannerRotating = true;
  const epoch = state.sessionEpoch ?? 0;
  try {
    await log(
      p,
      `planner: rotation start (tokens=${state.lastTokens ?? 'unknown'}, epoch=${epoch}, pending=${state.pendingRotate})`,
    );
    await refreshLastReply(p, state);
    // A clear that ran while the transcript was read ends this rotation (AISDLC-1575).
    if ((state.sessionEpoch ?? 0) !== epoch) return;
    await beginRotation(p, state, plan);
    if (!state.pendingRotate && !state.handoffTurnPending)
      await safe(() => p.storeSet(rotatePendingKey(state.name), null));
  } finally {
    state.plannerRotating = false;
  }
}

/**
 * AISDLC-1575: the reply a rotation carries is read from the transcript at rotation time, before the
 * handoff turn: the last assistant text of the session, not whatever a turn end captured earlier. When
 * nothing can be read the reply is dropped, never an older one.
 */
async function refreshLastReply(p: Ports, state: PlannerState): Promise<void> {
  const reply = await readTranscriptReply(p, { sessionId: state.sessionId });
  state.lastReply = reply;
  await safe(() => p.storeSet(lastReplyKey(state.name), reply || null));
  if (!reply)
    await log(p, 'planner: no reply could be read from the transcript; last-reply is omitted');
}

/** Event handlers, called by the module's single registration point (register.tsx) for the armed role. */
export async function plannerSessionReceive(
  state: PlannerState,
  $: Any,
  e: Any,
  next: Any,
): Promise<Any> {
  const p: Ports = {
    storeGet: (k) => $.store.get(hierarchyKey(state.project, k)),
    storeSet: (k, v) => $.store.set(hierarchyKey(state.project, k), v),
    runCommand: (a) => $.command.run(a),
    compact: (a) => $.session.compact(a),
    submit: (a) => $.prompt.submit(a),
    runProcess: (a) => $.process.run([a.command, ...a.args]),
  };
  // A failure in this gating hook must never swallow a message: fall through to the model.
  const handle = async () => {
    if (!state.enabled) return next(e);
    await resumeAfterClear(p, state);
    const raw = String(e?.text ?? '');
    const sender = senderOf(raw);
    // AISDLC-1464: a bare control word with no sender is framework text, never an operator answer.
    if (!sender && CONTROL_WORD.test(innerText(raw))) {
      await log(p, 'planner: a rotate with no dispatch sender was dropped, not shown to the model');
      return { consumed: 'hierarchy:unsent-control' };
    }
    if (DISPATCH_NAME.test(sender)) {
      const text = innerText(raw);
      if (await refusedControl(p, state, 'planner', sender, text)) {
        return { consumed: 'hierarchy:refused-control' };
      }
      // `cli-hierarchy clear planner` (RFC-0058 phase 4): rotate now, or at the end of the turn.
      if (/^rotate\b/i.test(text)) {
        // AISDLC-1466: a new request retries a handoff write that failed (the ceiling is disarmed).
        state.ceilingArmed = false;
        state.clearFailed = false;
        if ((await turnRunning(p, state)) || state.handoffTurnPending)
          await scheduleRotation(
            p,
            state,
            'planner: rotate requested, rotating at end of this turn; handoff routine runs first',
          );
        else {
          await scheduleRotation(p, state, 'planner: rotate requested; handoff routine runs first');
          await rotatePlanner(p, state, PLANNER_PLAN);
        }
        return { consumed: 'hierarchy:rotate' };
      }
      if (STATUS_NOISE.test(text)) return { consumed: 'hierarchy:status' };
    }
    return next(e);
  };
  return handle().catch(() => next(e));
}

/**
 * AISDLC-1753: attach the unread planner notices to the prompt that starts the next turn and mark them
 * read once the prompt is accepted. A notice the prompt itself carries is only marked read.
 */
export async function plannerPromptSubmit(
  state: PlannerState,
  $: Any,
  e: Any,
  next: Any,
): Promise<Any> {
  // The handoff turn is cleared right after: a notice shown there would be lost.
  if (!state.enabled || state.handoffTurnPending) return next(e);
  const run = (a: { command: string; args: string[] }) => $.process.run([a.command, ...a.args]);
  const unread = (await tierNotices(run, state, String(e?.text ?? ''), 'design')).slice(
    0,
    NOTICES_PER_TURN,
  );
  if (unread.length === 0) return next(e);
  const block = [
    'Unread decision notices from the board (answer or forward each):',
    ...unread.map((n) => `- ${n.at} ${n.text}`),
  ].join('\n');
  const result = await next({ ...e, context: [...(e.context ?? []), block] });
  if (!(result && typeof result === 'object' && 'drop' in result)) {
    await tierNotices(run, state, unread.map((n) => n.text).join('\n'), '');
  }
  return result;
}

export async function plannerTurnStart(
  state: PlannerState,
  $: Any,
  e: Any,
  next: Any,
): Promise<Any> {
  if (!state.enabled) return next(e);
  const p: Ports = {
    storeGet: (k) => $.store.get(hierarchyKey(state.project, k)),
    storeSet: (k, v) => $.store.set(hierarchyKey(state.project, k), v),
    runCommand: (a) => $.command.run(a),
    compact: (a) => $.session.compact(a),
    submit: (a) => $.prompt.submit(a),
    runProcess: (a) => $.process.run([a.command, ...a.args]),
  };
  await resumeAfterClear(p, state);
  if (typeof e?.sessionId === 'string') state.sessionId = e.sessionId;
  if (!e?.agentId) {
    state.inTurn = true;
    state.turnStartedAt = Date.now();
  }
  return next(e);
}

export async function plannerTurnComplete(
  state: PlannerState,
  $: Any,
  e: Any,
  next: Any,
): Promise<Any> {
  if (!state.enabled) return next(e);
  const p: Ports = {
    storeGet: (k) => $.store.get(hierarchyKey(state.project, k)),
    storeSet: (k, v) => $.store.set(hierarchyKey(state.project, k), v),
    runCommand: (a) => $.command.run(a),
    compact: (a) => $.session.compact(a),
    submit: (a) => $.prompt.submit(a),
    runProcess: (a) => $.process.run([a.command, ...a.args]),
  };
  if (e?.agentId) return next(e);
  if (typeof e?.sessionId === 'string') state.sessionId = e.sessionId;
  state.inTurn = false;
  // The handoff turn replies with a file path only: it must not replace the operator-facing last reply.
  if (state.handoffTurnPending !== true) {
    // The host's turn.complete carries no reply text (AISDLC-1100): read it from the transcript.
    const reply = await readTranscriptReply(p, e);
    if (reply) {
      state.lastReply = reply;
      await safe(() => p.storeSet(lastReplyKey(state.name), reply));
    }
  }
  // AISDLC-1466: the handoff turn's end runs `handoff write` as code, then the clear.
  await restoreLastReply(p, state);
  if (await rotationTurnEnd(p, state, PLANNER_PLAN)) {
    if (!state.pendingRotate && !state.handoffTurnPending)
      await safe(() => p.storeSet(rotatePendingKey(state.name), null));
  } else if (state.pendingRotate) {
    await rotatePlanner(p, state, PLANNER_PLAN);
  }
  return next(e);
}

export async function plannerSessionMeasure(
  state: PlannerState,
  $: Any,
  e: Any,
  next: Any,
): Promise<Any> {
  if (!state.enabled) return next(e);
  const p: Ports = {
    storeGet: (k) => $.store.get(hierarchyKey(state.project, k)),
    storeSet: (k, v) => $.store.set(hierarchyKey(state.project, k), v),
    runCommand: (a) => $.command.run(a),
    compact: (a) => $.session.compact(a),
    submit: (a) => $.prompt.submit(a),
    runProcess: (a) => $.process.run([a.command, ...a.args]),
  };
  await resumeAfterClear(p, state);
  const tokens = await readMeasure(p, state.name, e);
  if (recognisedTokens(e) !== null) state.lastTokens = tokens;
  if (await rotationOnMeasure(p, state, PLANNER_PLAN, tokens)) {
    // the ceiling, or a handoff turn past its deadline, was handled as part of the rotation
    if (!state.pendingRotate && !state.handoffTurnPending)
      await safe(() => p.storeSet(rotatePendingKey(state.name), null));
  } else if (tokens >= (state.rotateAt ?? PLANNER_ROTATE_AT_TOKENS)) {
    // Never mid-turn: a measure that lands while the main thread runs waits for its turn.complete.
    if (await turnRunning(p, state)) {
      await scheduleRotation(
        p,
        state,
        `planner: context ${Math.round(tokens / 1000)}k, rotating at end of this turn; handoff routine runs first`,
      );
    } else await rotatePlanner(p, state, PLANNER_PLAN);
  }
  return next(e);
}
