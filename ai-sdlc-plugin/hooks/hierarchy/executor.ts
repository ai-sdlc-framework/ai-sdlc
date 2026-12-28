// RFC-0058 phase 1 (AISDLC-1034): the executor role of the hierarchy hooks module.
// A hooks module may import only relative files and "claude-code", has no process or fs, and `claude plugin
// validate` refuses `$` passed around or reached through an optional chain: `$` is always spelled
// `$.noun.verb(...)` at the call site. So the handlers build a `Ports` object of such closures and every
// function here takes the ports (or plain values), never `$`.
type Any = any;

/** The host calls the executor role makes, each spelled `$.noun.verb(...)` in the handler that builds it. */
export interface Ports {
  storeGet: (key: string) => Promise<Any>;
  storeSet: (key: string, value: unknown) => Promise<unknown>;
  runCommand: (a: { command: string; args?: string }) => Promise<Any>;
  compact: (a: { instructions: string }) => Promise<Any>;
  submit: (a: { text: string }) => Promise<Any>;
  /** `$.process.run([command, ...args])`; absent on a host without it, which reads as "the board names nobody". */
  runProcess?: (a: { command: string; args: string[] }) => Promise<Any>;
}

/** Build the phase 0 spike passed on (AISDLC-1033); the module registers nothing below it. */
export const VERSION_FLOOR = '2.1.307';
/** Context size, in tokens, at which an executor rotates (the 120k executor threshold). */
export const ROTATE_AT_TOKENS = 120_000;
/**
 * AISDLC-1541: the hooks module build, recorded in every heartbeat so `cli-hierarchy status` can flag a host
 * that loaded an older build than the checkout. Bump it with any change under `hooks/hierarchy/`; status
 * reads this line from the checkout's copy of this file.
 */
export const HOOKS_MODULE_BUILD = 10;
/**
 * Prints `{"v":<n>|null}`: `contextThresholds[argv[2]]` of `<argv[1]>/config.json` when it is a positive integer
 * (same rule as `resolveThresholds` in pipeline-cli; AISDLC-1163).
 */
export const THRESHOLD_SCRIPT =
  "const fs=require('fs'),p=require('path');let v=null;try{const t=JSON.parse(fs.readFileSync(p.join(process.argv[1],'config.json'),'utf8')).contextThresholds;const n=t&&typeof t==='object'?t[process.argv[2]]:null;if(typeof n==='number'&&Number.isInteger(n)&&n>0)v=n}catch(e){}console.log(JSON.stringify({v}))";

/**
 * The rotation threshold for a role: the configured `contextThresholds` value, else `fallback` (the role's
 * constant) on a missing file, an invalid value, or a host without `process.run`.
 */
export async function resolveRotateAt(
  run: ((a: { command: string; args: string[] }) => Promise<Any>) | undefined,
  boardDir: string | undefined,
  role: string,
  fallback: number,
): Promise<number> {
  if (!run) return fallback;
  const r = await safe(() =>
    run({
      command: 'node',
      args: ['-e', THRESHOLD_SCRIPT, boardDir ?? '.ai-sdlc/dispatch', role],
    }),
  );
  const out = String(((r.value ?? {}) as Any).stdout ?? '');
  try {
    const v = JSON.parse(out.trim().split('\n').pop() ?? '').v;
    return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : fallback;
  } catch {
    return fallback;
  }
}

/** A slash command is run with `$.command.run` (the host refuses `$.prompt.submit` of a text starting with `/`). */
export const RESUME_COMMAND = 'ai-sdlc:executor';
/** A carried rotation record older than this is stale (a clear that never reached a new session). */
export const ROTATION_TTL_MS = 10 * 60 * 1000;
/** Longest last reply carried into the planner's resume command arguments. */
export const LAST_REPLY_MAX_CHARS = 4000;

/**
 * AISDLC-1517: Claude Code keeps one plugin store file per plugin for the whole machine, so every project's
 * hierarchy sessions share it. Every hierarchy key is therefore built here from the session's own project
 * (`hierarchy/<project>/<name>`) and no key is read or written any other way. The names below are the
 * `<name>` part only; the ports scope them.
 */
export const UNSCOPED_PROJECT = 'unscoped';
export function hierarchyKey(project: string | undefined, name: string): string {
  return `hierarchy/${project || UNSCOPED_PROJECT}/${name}`;
}
/** Keys the module wrote before AISDLC-1517, shared by every project. Read only to drop what they hold. */
export const LEGACY_REENTER_QUEUE_KEY = 'hierarchy/dispatch-reenter-queue';

export const LOG_KEY = 'log';
/** AISDLC-1704: the newest lines kept per log key; the store is capped at 4 MiB for the whole machine. */
export const LOG_MAX_LINES = 300;
/** The unscoped log key written before AISDLC-1517; removed at session start. */
export const LEGACY_LOG_KEY = 'hierarchy/log';
/** AISDLC-1464: the rotation log, one JSON line per module rotation attempt, under `<board>/log/`. */
export const ROTATION_LOG_FILE = 'rotations.jsonl';
export const ROTATION_KEY = 'rotation';

/** What differs between the roles' rotations; the function that rotates is shared (RFC-0058 OQ-1). */
export interface RotationPlan {
  role: string;
  /** Slash command run in the new session after the clear. */
  resume: string;
  /**
   * The handoff turn the module submits before the clear (AISDLC-1448). AISDLC-1466: enrichment only,
   * bounded to one turn or 5 minutes; the clear waits for the code-run `handoff write`, never this turn.
   */
  prompt: string;
  /** The role's threshold constant, used when no configured one was resolved (the ceiling's base). */
  rotateAt: number;
  /** Summary prompt for the compact fallback. */
  summary: string;
  /** Carry the last reply into the resume command's arguments (the planner prints it after a clear). */
  replyAsArgs?: boolean;
  /**
   * AISDLC-1575: decide the handoff file once per rotation (`handoff mark`), name its absolute path in the
   * prompt and pass it to `handoff write --pin`, so no session has to work out the path.
   */
  pinHandoffPath?: boolean;
}

/** The executor's handoff turn (AISDLC-1448): the same RESUME-block contract as the planner's. */
export const EXECUTOR_HANDOFF_PROMPT =
  'Handoff routine (context rotation; the module writes the handoff and clears after this turn, or ' +
  'after 5 minutes): run ' +
  '`node "$PIPELINE_CLI_BIN/cli-hierarchy.mjs" handoff write --role executor --board-dir "$BOARD_DIR" ' +
  "--resume-file - <<'RESUME'`, then your RESUME HERE text on the following lines and a last line `RESUME`. " +
  'The command replaces the `## RESUME HERE` block; do not edit the handoff file yourself. The text must ' +
  'name: the task you hold and its pipeline step, what you were doing, and what you wait on. Reply with ' +
  'the file path the command prints, only.';

export const EXECUTOR_PLAN: RotationPlan = {
  role: 'executor',
  resume: RESUME_COMMAND,
  prompt: EXECUTOR_HANDOFF_PROMPT,
  rotateAt: ROTATE_AT_TOKENS,
  summary:
    'Summarise for the hierarchy executor: its role (executor), that it holds no task, the board ' +
    'directory, and that its next step is /ai-sdlc:executor. Drop everything about the finished task.',
};
export const SUMMARY_PROMPT = EXECUTOR_PLAN.summary;

/** The primitives the executor role uses; `session.measure` is an event, so its pull-side twin `usage` stands in. */
export const PRIMITIVES = [
  'prompt.submit',
  'command.run',
  'session.compact',
  'session.measure',
  'session.send',
  'process.run', // AISDLC-1082: the module-health heartbeat is written through it
] as const;

/**
 * The host's `$.session.version()` is a string on some builds and `{ version: { VERSION, BUILD_TIME, ... } }`
 * on others (2.1.309). Read the known fields in order; never stringify the object (the build date matches too).
 */
export function versionString(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (!v || typeof v !== 'object') return null;
  const o = v as Any;
  const inner = o.version;
  if (inner && typeof inner === 'object' && typeof inner.VERSION === 'string') return inner.VERSION;
  if (typeof inner === 'string') return inner;
  if (typeof o.VERSION === 'string') return o.VERSION;
  return null;
}

/** What a refusal line prints for the host value: the extracted string, else the object's keys, never `[object Object]`. */
export function describeVersion(v: unknown): string {
  const s = versionString(v);
  if (s) return s;
  if (v && typeof v === 'object') return `{${Object.keys(v).join(',')}}`;
  return v == null ? 'unknown' : String(v);
}

export function parseVersion(v: unknown): number[] | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(versionString(v) ?? '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function atLeast(version: unknown, floor: string): boolean {
  const a = parseVersion(version);
  const b = parseVersion(floor)!;
  if (!a) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

/** AISDLC-1082: where a swallowed failure is reported; set by the module once a store port exists. */
let swallowSink: ((line: string) => Promise<void> | void) | undefined;
let reporting = false;

export function setSwallowSink(sink: ((line: string) => Promise<void> | void) | undefined): void {
  swallowSink = sink;
}

/** The primitive a thunk calls, read from its source (`$.process.run`, `p.send`), for the failure line. */
function primitiveOf(fn: () => unknown): string {
  return /(?:\$|\bp|\bdp)\.[A-Za-z]+(?:\.[A-Za-z]+)?/.exec(String(fn))?.[0] ?? 'unknown';
}

export async function safe<T>(
  fn: () => Promise<T> | T,
  what?: string,
): Promise<{ ok: boolean; value?: T; error?: string }> {
  try {
    return { ok: true, value: await fn() };
  } catch (err) {
    // AISDLC-1479: the message also goes back to the caller, so a rejection can be named where it is recorded.
    const text = err instanceof Error ? err.message : String(err);
    if (swallowSink && !reporting) {
      reporting = true;
      try {
        await swallowSink(`swallowed ${what ?? primitiveOf(fn)}: ${text}`);
      } catch {
        // reporting must never fail the caller
      } finally {
        reporting = false;
      }
    }
    return { ok: false, error: text };
  }
}

/**
 * False only when the primitive itself is absent: a TypeError "is not a function", or one reading the verb
 * off a missing noun (`reading 'submit'`). The validator refuses `typeof $.noun.verb`, so the probe is a
 * call with an argument of the wrong type (a bare string, never an object with fields); a host that rejects
 * it, by throwing or by `{ drop }`, has the primitive and the probe did nothing.
 */
const PROBE_TIMEOUT_MS = 2_000;

export async function exists(
  call: () => Promise<unknown> | unknown,
  verb: string,
): Promise<boolean> {
  try {
    // AISDLC-1064: a probe that never settles still proves the primitive exists; do not wait on it.
    let timer: any;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PROBE_TIMEOUT_MS);
    });
    await Promise.race([Promise.resolve().then(call), limit]);
    clearTimeout(timer);
    return true;
  } catch (err) {
    const m = err instanceof TypeError ? err.message : '';
    return !(m.includes('is not a function') || m.includes(`reading '${verb}'`));
  }
}

/** A `{ drop }` result means the host refused the call. */
export function ran(r: { ok: boolean; value?: unknown }): boolean {
  const v = r.value as Any;
  return r.ok && !(v && typeof v === 'object' && 'drop' in v);
}

/** Append one line to the module log (`$.store`, since there is no file API) and echo it when possible. */
export async function log(p: Pick<Ports, 'storeGet' | 'storeSet'>, line: string): Promise<void> {
  const msg = `[hierarchy] ${line}`;
  await safe(async () => {
    const lines = [...(((await p.storeGet(LOG_KEY)) as string[]) ?? []), msg];
    await p.storeSet(LOG_KEY, lines.slice(-LOG_MAX_LINES));
  });
  if (typeof console !== 'undefined') console.error(msg);
}

const ROLES = ['executor', 'operator-dispatch', 'planner'];

/**
 * The session's hierarchy role: the launch env (`HIERARCHY_ROLE`, or the `AI_SDLC_HIERARCHY_ROLE` the
 * launcher sets), else the module option of the same name, else the role carried across a clear.
 * INTERIM: a hooks module has no process or fs, so the env comes from `$.env.get` when the host offers it.
 */
export function pickRole(candidates: unknown[]): string | null {
  for (const c of candidates) if (typeof c === 'string' && ROLES.includes(c)) return c;
  return null;
}

/**
 * OQ-5 guard. Returns null when the host is new enough and offers every primitive the role uses, else
 * the one log line that names the miss and the floor. `present` maps each primitive to whether it exists.
 */
export function guard(
  version: unknown,
  present: Record<string, boolean>,
  names: readonly string[] = PRIMITIVES,
): string | null {
  if (!atLeast(version, VERSION_FLOOR)) {
    return `not registering: Claude Code ${describeVersion(version)} is below the floor ${VERSION_FLOOR} (session.version)`;
  }
  for (const name of names) {
    if (!present[name]) {
      return `not registering: primitive ${name} is missing (floor ${VERSION_FLOOR}, running ${describeVersion(version)})`;
    }
  }
  return null;
}

/** Strip the cross-session envelope (and its backslash-escaped subagent form) down to the sender's text. */
export function innerText(raw: string): string {
  return raw.replace(/<\\?\/?(?:cross-session-message|agent-message)\b[^>]*>/g, '').trim();
}

export function senderOf(raw: string): string {
  // The host now sends from="uds:/tmp/cc-socks/<pid>.sock" plus from-name="<session name>": prefer the name.
  const tag = /<cross-session-message\b[^>]*>/.exec(raw)?.[0] ?? '';
  return /\bfrom-name="([^"]*)"/.exec(tag)?.[1] ?? /\bfrom="([^"]*)"/.exec(tag)?.[1] ?? '';
}

/** The raw `from=` address (a `uds:/...sock` path on current hosts), used for reply allowlisting. */
export function senderAddressOf(raw: string): string {
  const tag = /<cross-session-message\b[^>]*>/.exec(raw)?.[0] ?? '';
  return /\bfrom="([^"]*)"/.exec(tag)?.[1] ?? '';
}

export const DISPATCH_NAME = /(?:^|-)operator-dispatch(?:-\d+)?$/;
export const STATUS_NOISE = /^(status|ack|ping)\b/i;
/**
 * AISDLC-1464: the text of a bare rotate control word. With no cross-session sender it never came from
 * dispatch through `$.session.send`, so the module drops it instead of passing it to the model.
 */
export const CONTROL_WORD = /^rotate\s*$/i;

/** Tokens in a `session.measure` payload, or null when no known field carries a number (AISDLC-1100). */
export function recognisedTokens(e: Any): number | null {
  // The host sends `{ context: { tokens, window, percent } }`; the flat fields are older guesses.
  const direct = e?.context?.tokens ?? e?.contextTokens ?? e?.tokens ?? e?.totalTokens;
  if (typeof direct === 'number' && Number.isFinite(direct)) return direct;
  const u = e?.usage ?? e ?? {};
  const keys = ['input', 'cacheWrite', 'cacheRead', 'output'];
  if (!keys.some((k) => typeof u[k] === 'number')) return null;
  return keys.reduce((n, k) => n + (typeof u[k] === 'number' ? u[k] : 0), 0);
}

/** Tokens in the context from a `session.measure` payload; 0 only for an unrecognised shape. */
export function measuredTokens(e: Any): number {
  return recognisedTokens(e) ?? 0;
}

let shapeLogged = false;

/**
 * Read a measure and record it: the last count goes to `measure/<name>` (scoped by project) for `cli-hierarchy status`,
 * and an unrecognised payload is logged once with its keys instead of being read silently as 0.
 */
export async function readMeasure(
  p: Pick<Ports, 'storeGet' | 'storeSet'>,
  name: string | undefined,
  e: Any,
): Promise<number> {
  const t = recognisedTokens(e);
  if (t === null) {
    if (!shapeLogged) {
      shapeLogged = true;
      const keys = e && typeof e === 'object' ? Object.keys(e).join(',') : typeof e;
      await log(
        p,
        `session.measure payload not recognised (keys: ${keys}); reading it as 0 tokens`,
      );
    }
    return 0;
  }
  if (name) {
    await safe(() => p.storeSet(`measure/${name}`, { tokens: t, at: new Date().toISOString() }));
  }
  return t;
}

/** Prints the nearest ancestor of the cwd holding a `.git` entry (empty when none). */
const ROOT_SCRIPT =
  "const fs=require('fs'),p=require('path');let d=process.cwd();for(;;){if(fs.existsSync(p.join(d,'.git'))){process.stdout.write(d);break}const u=p.dirname(d);if(u===d)break;d=u}";

type Run = (a: { command: string; args: string[] }) => Promise<Any>;

/**
 * AISDLC-1181: the one resolver every handoff writer uses, so the board path handed to `process.run` is
 * always absolute. A relative `.ai-sdlc/dispatch` followed the session cwd (for example `.claude/memory`)
 * and left untracked files in the parent checkout. Order: an absolute `boardDir`, `CLAUDE_PROJECT_DIR`
 * (read by the caller through `$.env.get`; a hooks module has no `process` global), the project root found from the cwd. Returns `undefined` (the caller writes nothing) when none resolves.
 * A hooks module may import nothing but local files, so the root lookup runs in a child node process.
 */
export async function resolveBoardDir(
  run: Run,
  boardDir?: string,
  projectDir?: string,
): Promise<string | undefined> {
  if (boardDir)
    return boardDir.startsWith('/') || /^[A-Za-z]:[\\/]/.test(boardDir) ? boardDir : undefined;
  const env = projectDir;
  if (env && (env.startsWith('/') || /^[A-Za-z]:[\\/]/.test(env)))
    return `${env}/.ai-sdlc/dispatch`;
  const r = await safe(() => run({ command: 'node', args: ['-e', ROOT_SCRIPT] }));
  const root = String(((r.value ?? {}) as Any).stdout ?? '').trim();
  return root ? `${root}/.ai-sdlc/dispatch` : undefined;
}

/**
 * Prints, for the roster file in argv[1] and the session name in argv[2]: `project` mode, the project of that
 * entry, else the one project every entry shares; `role` mode, the role of that entry; `planner` mode, the name
 * of the running planner entry. Empty when unknown.
 */
export const ROSTER_SCRIPT =
  "try{const r=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));const s=Array.isArray(r.sessions)?r.sessions:[];const e=s.find(x=>x&&x.name===process.argv[3]);if(process.argv[2]==='role'){process.stdout.write(e&&typeof e.role==='string'?e.role:'')}else if(process.argv[2]==='planner'){const q=s.find(x=>x&&x.role==='planner'&&x.status==='running'&&typeof x.name==='string');process.stdout.write(q?q.name:'')}else{const ps=[...new Set(s.map(x=>x&&x.project).filter(x=>typeof x==='string'&&x))];process.stdout.write(e&&typeof e.project==='string'&&e.project?e.project:ps.length===1?ps[0]:'')}}catch(e){}";

const sanitizeProject = (t: string): string =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * AISDLC-1517: the project this session belongs to, as the roster records it (the entry of `sessionName`,
 * else the one project the roster holds). A roster without one reads as the repository basename, the same
 * default `cli-hierarchy` applies; never empty.
 */
export async function resolveProject(
  run: Run,
  boardDir: string | undefined,
  projectDir: string | undefined,
  sessionName: string,
): Promise<string> {
  const board = await resolveBoardDir(run, boardDir, projectDir);
  if (board) {
    const r = await safe(() =>
      run({
        command: 'node',
        args: ['-e', ROSTER_SCRIPT, `${board}/hierarchy.json`, 'project', sessionName],
      }),
    );
    const fromRoster = sanitizeProject(String(((r.value ?? {}) as Any).stdout ?? '').trim());
    if (fromRoster) return fromRoster;
    const root = board.replace(/[\\/]+\.ai-sdlc[\\/]dispatch[\\/]?$/, '');
    const base = sanitizeProject(root.split(/[\\/]/).filter(Boolean).pop() ?? '');
    if (base) return base;
  }
  return UNSCOPED_PROJECT;
}

/**
 * AISDLC-1517: true when `sender` is a dispatch session of THIS roster. A name that merely looks like one
 * (`<other-project>-operator-dispatch`) is not: the roster of the session's own board decides.
 */
export async function isRosterDispatch(
  run: Run | undefined,
  where: { boardDir?: string; projectDir?: string },
  sender: string,
): Promise<boolean> {
  return (await rosterRole(run, where, sender)) === 'operator-dispatch';
}

/** AISDLC-1550: the role the roster file of this board gives `sender`; empty when unlisted or unreadable. */
export async function rosterRole(
  run: Run | undefined,
  where: { boardDir?: string; projectDir?: string },
  sender: string,
): Promise<string> {
  if (!run || !sender || sender === 'unknown') return '';
  const board = await resolveBoardDir(run, where.boardDir, where.projectDir);
  if (!board) return '';
  const r = await safe(() =>
    run({
      command: 'node',
      args: ['-e', ROSTER_SCRIPT, `${board}/hierarchy.json`, 'role', sender],
    }),
  );
  return String(((r.value ?? {}) as Any).stdout ?? '').trim();
}

/** AISDLC-1678: the roster name of this board's running planner; empty when there is none or it is unreadable. */
export async function rosterPlannerName(
  run: Run,
  where: { boardDir?: string; projectDir?: string },
): Promise<string> {
  const board = await resolveBoardDir(run, where.boardDir, where.projectDir);
  if (!board) return '';
  const r = await safe(() =>
    run({ command: 'node', args: ['-e', ROSTER_SCRIPT, `${board}/hierarchy.json`, 'planner', ''] }),
  );
  return String(((r.value ?? {}) as Any).stdout ?? '').trim();
}

/** Prints the `binDir` of the JSON record in argv[1] (empty when unreadable). */
const BIN_DIR_SCRIPT =
  "try{const d=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).binDir;if(typeof d==='string')process.stdout.write(d)}catch(e){}";

/**
 * AISDLC-1358: the directory `up` or `restart` ran from, recorded in `<board>/handoff/cli-bin.json`.
 * Empty when there is no record (this repository: the relative path is right).
 */
export async function readBinDir(
  run: (a: { command: string; args: string[] }) => Promise<Any>,
  boardDir: string | undefined,
  projectDir?: string,
): Promise<string | undefined> {
  const board = await resolveBoardDir(run, boardDir, projectDir);
  if (!board) return undefined;
  const r = await safe(() =>
    run({ command: 'node', args: ['-e', BIN_DIR_SCRIPT, `${board}/handoff/cli-bin.json`] }),
  );
  const dir = String(((r.value ?? {}) as Any).stdout ?? '').trim();
  return dir || undefined;
}

const isAbsolute = (f: string): boolean => f.startsWith('/') || /^[A-Za-z]:[\\/]/.test(f);

/**
 * AISDLC-1466: the absolute board directory and `cli-hierarchy.mjs` every module `handoff` call uses,
 * from the same resolver as the rotation-log writer, so a call never follows the session cwd. The bin is
 * the one `cli-bin.json` names (an adopter's), else `<project>/pipeline-cli/bin/cli-hierarchy.mjs` (this
 * repository); never a repo-relative path. Resolved once per session and cached on the state.
 */
export async function resolveHandoffTarget(
  run: Run,
  state: Pick<ExecutorState, 'boardDir' | 'projectDir' | 'cliBin' | 'resolvedBoard'>,
): Promise<{ board?: string; bin?: string }> {
  const board =
    state.resolvedBoard ?? (await resolveBoardDir(run, state.boardDir, state.projectDir));
  if (!board) return {};
  state.resolvedBoard = board;
  if (!state.cliBin || !isAbsolute(state.cliBin)) {
    const binDir = (await readBinDir(run, board))?.replace(/[\\/]+$/, '');
    const root =
      state.projectDir && isAbsolute(state.projectDir)
        ? state.projectDir.replace(/[\\/]+$/, '')
        : board.endsWith('/.ai-sdlc/dispatch')
          ? board.slice(0, -'/.ai-sdlc/dispatch'.length)
          : undefined;
    if (binDir && isAbsolute(binDir)) state.cliBin = `${binDir}/cli-hierarchy.mjs`;
    else if (binDir && root) state.cliBin = `${root}/${binDir}/cli-hierarchy.mjs`;
    else if (root) state.cliBin = `${root}/pipeline-cli/bin/cli-hierarchy.mjs`;
    else state.cliBin = undefined;
  }
  return { board, ...(state.cliBin ? { bin: state.cliBin } : {}) };
}

/** Writes the file named by argv[1] (creating its directory) with argv[2]. */
export const WRITE_SCRIPT =
  "const fs=require('fs');fs.mkdirSync(require('path').dirname(process.argv[1]),{recursive:true});fs.writeFileSync(process.argv[1],process.argv[2])";

/** Appends argv[2] and a newline to the file named by argv[1], creating its directory. */
export const APPEND_SCRIPT =
  "const fs=require('fs');fs.mkdirSync(require('path').dirname(process.argv[1]),{recursive:true});fs.appendFileSync(process.argv[1],process.argv[2]+'\\n')";

/**
 * Write (or append to) `<board>/<rel>` through `process.run`. Never throws; nothing is written when the
 * host has no `process.run` or no absolute board directory resolves.
 */
export async function writeBoardFile(
  run: Run | undefined,
  where: { boardDir?: string; projectDir?: string },
  rel: string,
  body: string,
  mode: 'write' | 'append' = 'write',
): Promise<boolean> {
  if (!run) return false;
  const board = await resolveBoardDir(run, where.boardDir, where.projectDir);
  if (!board) return false;
  const script = mode === 'append' ? APPEND_SCRIPT : WRITE_SCRIPT;
  const r = await safe(
    () => run({ command: 'node', args: ['-e', script, `${board}/${rel}`, body] }),
    'process.run',
  );
  return r.ok;
}

/** One line of the rotation log (AISDLC-1464): the evidence of whether a module clear happened. */
export interface RotationLogLine {
  at: string;
  role: string;
  session: string;
  /** Last context size the module measured, null when it never measured. */
  tokens: number | null;
  handoffOk: boolean;
  clearOk: boolean;
  /** The fallback taken when the clear was refused; `none` when the clear ran or nothing was cleared. */
  fallback: 'none' | 'compact' | 'exit';
  /** AISDLC-1466: why this step ran (a handoff write failure, the ceiling, the clear's trigger). */
  reason: string;
}

/** Append one {@link RotationLogLine} to `<board>/log/rotations.jsonl` (AISDLC-1464). Never throws. */
export async function recordRotation(
  p: Ports,
  state: ExecutorState,
  role: string,
  handoffOk: boolean,
  clearOk: boolean,
  fallback: RotationLogLine['fallback'],
  reason: string,
): Promise<boolean> {
  const line: RotationLogLine = {
    at: new Date().toISOString(),
    role,
    session: state.name ?? role,
    tokens: typeof state.lastTokens === 'number' ? state.lastTokens : null,
    handoffOk,
    clearOk,
    fallback,
    reason,
  };
  return writeBoardFile(
    p.runProcess,
    state,
    `log/${ROTATION_LOG_FILE}`,
    JSON.stringify(line),
    'append',
  );
}

/**
 * The delivery receipt a receiving module writes for a message from dispatch (AISDLC-1464), in
 * `<board>/handoff/receipt-<name>.json`: who sent it, its first words, and whether the module consumed
 * it or forwarded it to the model. `cli-hierarchy status` compares it with the sender's last send.
 * `anySender` (the dispatch session, AISDLC-1498) records a message from any sender, not only dispatch.
 */
export async function writeReceipt(
  run: Run | undefined,
  where: { boardDir?: string; projectDir?: string },
  name: string,
  raw: string,
  result: unknown,
  anySender = false,
): Promise<void> {
  const from = senderOf(raw);
  // Only dispatch records its sends (`sent-<to>.json`), so only a dispatch message gets a receipt: a peer's
  // message never overwrites it, and an executor's frequent status pings spawn no write.
  if ((!anySender && !DISPATCH_NAME.test(from)) || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name))
    return;
  const consumed =
    result && typeof result === 'object' && typeof (result as Any).consumed === 'string'
      ? String((result as Any).consumed)
      : undefined;
  const body = JSON.stringify({
    session: name,
    from,
    text: innerText(raw).slice(0, 80),
    outcome: consumed ? 'consumed' : 'forwarded',
    ...(consumed ? { consumed } : {}),
    at: new Date().toISOString(),
  });
  await writeBoardFile(run, where, `handoff/receipt-${name}.json`, body);
}

/** The id a gap watchdog report carries (AISDLC-1525): `[watchdog-report <message id>]`. */
export const WATCHDOG_REPORT_ID = /\[watchdog-report ([0-9]+-[a-z0-9]+)\]/;

/**
 * AISDLC-1525: the receipt for each gap watchdog report a message carries (a folded notice holds several,
 * AISDLC-1682), in `<board>/handoff/watchdog-receipts/<id>.json`. Written when the planner's prompt carrying
 * the report is submitted (the message was not consumed by the module), so the watchdog confirms the delivery
 * on its next run. A message with no report id, or one the module consumed, records nothing.
 */
export async function writeWatchdogReceipt(
  run: Run | undefined,
  where: { boardDir?: string; projectDir?: string },
  name: string,
  raw: string,
  result: unknown,
): Promise<void> {
  const consumed =
    result && typeof result === 'object' && typeof (result as Any).consumed === 'string';
  if (consumed) return;
  const ids = [...innerText(raw).matchAll(new RegExp(WATCHDOG_REPORT_ID, 'g'))].map((m) => m[1]!);
  for (const id of new Set(ids)) {
    const body = JSON.stringify({ id, session: name, at: new Date().toISOString() });
    await writeBoardFile(run, where, `handoff/watchdog-receipts/${id}.json`, body);
  }
}

export interface ExecutorState {
  /** Set by the session.start gate once the role, version and probes passed; every handler checks it. */
  enabled?: boolean;
  /** Roster name, keys the stored last measure. */
  name?: string;
  /** A mod-run clear ended the session and the resume command has not run in the new one yet. */
  resumePending?: boolean;
  /** Resolved rotation threshold in tokens (config.json `contextThresholds`); the role constant when unset. */
  rotateAt?: number;
  /** A measure crossed the threshold while a task ran; rotate at the task's last turn. */
  pendingRotate: boolean;
  /** A main-loop turn is running now (turn.start seen, turn.complete not yet); an idle executor has none. */
  turnInFlight?: boolean;
  lastReply: string;
  /** Board directory the busy predicate reads (module option `boardDir`). */
  boardDir?: string;
  /** Absolute `cli-hierarchy.mjs` path (AISDLC-1466: from `cli-bin.json`, else `<project>/pipeline-cli/bin`). */
  cliBin?: string;
  /** Absolute board directory, resolved once by {@link resolveHandoffTarget}. */
  resolvedBoard?: string;
  /** The best-effort handoff turn was submitted; its turn end (or its deadline) runs the code gate. */
  handoffTurnPending?: boolean;
  /** Epoch ms after which the handoff turn no longer delays the code gate (AISDLC-1466: 5 minutes). */
  handoffTurnDeadline?: number;
  /**
   * AISDLC-1466: `handoff write` failed twice, so nothing was cleared; the session compacts at
   * {@link CEILING_FACTOR} times its threshold, and exits if the compaction is refused.
   */
  ceilingArmed?: boolean;
  /**
   * AISDLC-1704: the clear step threw, so no further handoff prompt is submitted until a rotate request,
   * a new session, or a measure under the threshold (the context was cleared by hand).
   */
  clearFailed?: boolean;
  /** AISDLC-1704: the rotation record in memory, so a refused store write cannot lose the resume. */
  carried?: Record<string, unknown>;
  /** `CLAUDE_PROJECT_DIR`, read at session.start; resolves the board for the rotation log. */
  projectDir?: string;
  /** AISDLC-1517: the roster's project of this session; scopes every plugin-store key (see {@link hierarchyKey}). */
  project?: string;
  /** Last context size a `session.measure` reported; recorded in the rotation log. */
  lastTokens?: number;
  /** AISDLC-1575: the one handoff path of the rotation in progress; dropped at the clear. */
  handoffFile?: string;
  /** AISDLC-1575: a rotation is being started (its awaits are open); a second trigger is ignored. */
  rotationBusy?: boolean;
  /** AISDLC-1575: counts clears; a rotation started in an earlier session never acts in the next one. */
  sessionEpoch?: number;
}

/** AISDLC-1466: the model's handoff turn is enrichment, bounded to one turn or this long. */
export const HANDOFF_TURN_MAX_MS = 5 * 60 * 1000;
/** `handoff write` runs as code this many times (the first and one retry) before the ceiling is armed. */
export const HANDOFF_WRITE_ATTEMPTS = 2;
/** Multiple of the rotation threshold at which a session whose handoff write failed compacts. */
export const CEILING_FACTOR = 1.5;

/** Exits 0 when the file named by argv[1] exists, else 1. */
export const FILE_EXISTS_SCRIPT =
  "const p=require('process');p.exitCode=require('fs').existsSync(p.argv[1])?0:1";

const exitCodeOf = (r: { ok: boolean; value?: unknown }): number => {
  const v = (r.value ?? {}) as Any;
  const code = v.exitCode ?? v.status ?? v.code;
  return r.ok && typeof code === 'number' ? code : 1;
};

/**
 * Run `cli-hierarchy handoff <action>` for this session with the absolute bin and `--board-dir` of
 * {@link resolveHandoffTarget}; never throws (a failed or impossible run reads as code 1 with a reason).
 */
export async function handoffCli(
  p: Ports,
  state: ExecutorState,
  role: string,
  args: string[],
): Promise<{ code: number; json: Any; error: string }> {
  if (!p.runProcess) return { code: 1, json: null, error: 'the host has no process.run' };
  const target = await resolveHandoffTarget(p.runProcess, state);
  if (!target.board) return { code: 1, json: null, error: 'no absolute board directory resolved' };
  if (!target.bin) return { code: 1, json: null, error: 'no cli-hierarchy bin resolved' };
  const r = await safe(() =>
    p.runProcess!({
      command: 'node',
      args: [
        target.bin!,
        'handoff',
        ...args,
        '--role',
        role,
        '--name',
        state.name ?? role,
        '--board-dir',
        target.board!,
      ],
    }),
  );
  const v = (r.value ?? {}) as Any;
  let json: Any = null;
  try {
    json = JSON.parse(
      String(v.stdout ?? '')
        .trim()
        .split('\n')
        .pop() ?? '',
    );
  } catch {
    json = null;
  }
  const code = exitCodeOf(r);
  const error = r.ok
    ? (String(v.stderr ?? '')
        .trim()
        .split('\n')[0]
        ?.slice(0, 200) ?? '')
    : 'process.run threw';
  return { code, json, error };
}

/** True while an AskUserQuestion has no answer (pipeline-cli `handoff asking`); such a session is busy. */
export async function operatorQuestionPending(
  p: Ports,
  state: ExecutorState,
  role: string,
): Promise<boolean> {
  const r = await handoffCli(p, state, role, ['asking']);
  return r.code === 0 && r.json?.pending === true;
}

/**
 * AISDLC-1466: the one gate before a clear, run as code: `cli-hierarchy handoff write` through
 * `$.process.run`. A zero exit code plus the named file existing is the proof; no model turn is needed.
 */
export async function writeHandoffAsCode(
  p: Ports,
  state: ExecutorState,
  role: string,
): Promise<{ ok: boolean; reason: string }> {
  const r = await handoffCli(
    p,
    state,
    role,
    state.handoffFile ? ['write', '--pin', state.handoffFile] : ['write'],
  );
  if (r.code !== 0)
    return { ok: false, reason: `handoff write exited ${r.code}${r.error ? `: ${r.error}` : ''}` };
  const file = r.json?.file;
  if (typeof file !== 'string' || !file)
    return { ok: false, reason: 'handoff write printed no file' };
  const exists = await safe(() =>
    p.runProcess!({ command: 'node', args: ['-e', FILE_EXISTS_SCRIPT, file] }),
  );
  if (exitCodeOf(exists) !== 0) return { ok: false, reason: `handoff file missing: ${file}` };
  return { ok: true, reason: `handoff written to ${file}` };
}

/**
 * Begin a rotation (AISDLC-1466): submit the handoff prompt as a best-effort enrichment turn, then
 * write the handoff as code and clear at that turn's end, or after {@link HANDOFF_TURN_MAX_MS}. A
 * refused prompt goes straight to the code gate. A pending operator question defers the rotation to the
 * first turn.complete after the answer.
 */
export async function beginRotation(
  p: Ports,
  state: ExecutorState,
  plan: RotationPlan,
): Promise<void> {
  if (state.handoffTurnPending) {
    if (Date.now() >= (state.handoffTurnDeadline ?? 0))
      await finishRotation(p, state, plan, 'the handoff turn ran past its 5-minute limit');
    return;
  }
  // AISDLC-1575: one rotation, one handoff prompt. The flag is set before the first await, so a second
  // trigger arriving while the first still awaits (three in 600 ms were seen) returns here.
  if (state.rotationBusy) {
    await log(p, `${plan.role}: rotation already starting; this trigger is ignored`);
    return;
  }
  // A failed handoff write is not retried on every measure: the ceiling (or a new rotate request) acts.
  if (state.ceilingArmed || state.clearFailed) return;
  state.rotationBusy = true;
  try {
    await startRotation(p, state, plan);
  } finally {
    state.rotationBusy = false;
  }
}

async function startRotation(p: Ports, state: ExecutorState, plan: RotationPlan): Promise<void> {
  const epoch = state.sessionEpoch ?? 0;
  if (await operatorQuestionPending(p, state, plan.role)) {
    if (!state.pendingRotate)
      await log(
        p,
        `${plan.role}: rotation deferred, an operator question is pending; the handoff prompt follows the answer`,
      );
    state.pendingRotate = true;
    return;
  }
  let text = plan.prompt;
  if (plan.pinHandoffPath) {
    const marked = await handoffCli(p, state, plan.role, ['mark']);
    const file = marked.json?.file;
    if (typeof file === 'string' && file) {
      state.handoffFile = file;
      text =
        `${plan.prompt.replace('--board-dir "$BOARD_DIR"', `--board-dir "$BOARD_DIR" --pin "${file}"`)} The handoff file of this rotation is ${file}: edit that file only, and name ` +
        'that exact path in your reply.';
    } else state.handoffFile = undefined;
  }
  // AISDLC-1575: a clear that ran while this awaited ends the rotation: the new session is not rotated.
  if ((state.sessionEpoch ?? 0) !== epoch) {
    await log(p, `${plan.role}: rotation dropped, the session was cleared while it started`);
    return;
  }
  state.pendingRotate = false;
  const sent = await safe(() => p.submit({ text }));
  if (ran(sent)) {
    state.handoffTurnPending = true;
    state.handoffTurnDeadline = Date.now() + HANDOFF_TURN_MAX_MS;
    await log(
      p,
      `${plan.role}: handoff turn submitted (best effort, one turn or 5 minutes); the module then writes the handoff and clears`,
    );
    return;
  }
  await log(p, `${plan.role}: handoff turn refused; writing the handoff as code now`);
  await finishRotation(p, state, plan, 'the handoff turn was refused');
}

/**
 * The code-run gate (AISDLC-1466): `handoff write` (retried once), then the clear. Two failures never
 * clear: the ceiling is armed instead, and acts at once when the context is already past it.
 */
export async function finishRotation(
  p: Ports,
  state: ExecutorState,
  plan: RotationPlan,
  trigger: string,
): Promise<void> {
  state.handoffTurnPending = false;
  state.handoffTurnDeadline = undefined;
  state.pendingRotate = false;
  let w = { ok: false, reason: 'not run' };
  for (let attempt = 1; attempt <= HANDOFF_WRITE_ATTEMPTS; attempt++) {
    w = await writeHandoffAsCode(p, state, plan.role);
    if (w.ok) break;
    await log(p, `${plan.role}: handoff write failed (attempt ${attempt}): ${w.reason}`);
    if (attempt < HANDOFF_WRITE_ATTEMPTS)
      await recordRotation(p, state, plan.role, false, false, 'none', `retrying: ${w.reason}`);
  }
  if (w.ok) {
    const epoch = state.sessionEpoch ?? 0;
    const rotated = await safe(() => rotate(p, state, plan, `${trigger}; ${w.reason}`), 'rotate');
    // A throw after the clear ran belongs to the old session: the new one is not blocked.
    if (rotated.ok || (state.sessionEpoch ?? 0) !== epoch) return;
    state.clearFailed = true;
    state.resumePending = false;
    state.carried = undefined;
    const why = `${trigger}; the clear step failed: ${rotated.error}; no further handoff prompt until a rotate request or a new session`;
    await log(p, `${plan.role}: ${why}`);
    await recordRotation(p, state, plan.role, true, false, 'none', why);
    return;
  }
  state.ceilingArmed = true;
  const reason = `handoff write failed twice (${w.reason}); not clearing, compacting at ${CEILING_FACTOR}x the threshold`;
  await log(p, `${plan.role}: ${reason}`);
  await recordRotation(p, state, plan.role, false, false, 'none', reason);
  if ((state.lastTokens ?? 0) >= ceilingOf(state, plan)) await ceiling(p, state, plan);
}

/** Tokens at which a session whose handoff write failed compacts. */
export function ceilingOf(state: ExecutorState, plan: RotationPlan): number {
  return Math.round((state.rotateAt ?? plan.rotateAt) * CEILING_FACTOR);
}

/**
 * The ceiling (AISDLC-1466): a session with no written handoff compacts with the role's summary prompt;
 * if the compaction is refused it ends, so `cli-hierarchy up` starts a fresh one. Either way it is logged.
 */
export async function ceiling(
  p: Ports,
  state: ExecutorState,
  plan: RotationPlan,
): Promise<'compact' | 'exit'> {
  state.ceilingArmed = false;
  const at = `context ${state.lastTokens ?? 0} reached the ${CEILING_FACTOR}x ceiling with no handoff written`;
  if (ran(await safe(() => p.compact({ instructions: plan.summary })))) {
    await log(p, `${plan.role}: ${at}; compacted`);
    await recordRotation(p, state, plan.role, false, false, 'compact', `${at}; compacted`);
    return 'compact';
  }
  const reason = `${at}; compaction refused, ending the session for cli-hierarchy up`;
  await log(p, `${plan.role}: ${reason}`);
  await recordRotation(p, state, plan.role, false, false, 'exit', reason);
  await safe(() => p.runCommand({ command: 'exit' }));
  return 'exit';
}

/**
 * The rotation work a measure does before the threshold check: the ceiling once armed, and the code gate
 * once a handoff turn is past its deadline. True when the measure belonged to a rotation in progress.
 */
export async function rotationOnMeasure(
  p: Ports,
  state: ExecutorState,
  plan: RotationPlan,
  tokens: number,
): Promise<boolean> {
  if (state.ceilingArmed) {
    if (tokens >= ceilingOf(state, plan)) await ceiling(p, state, plan);
    return true;
  }
  if (state.handoffTurnPending) {
    if (Date.now() >= (state.handoffTurnDeadline ?? 0))
      await finishRotation(p, state, plan, 'the handoff turn ran past its 5-minute limit');
    return true;
  }
  if (state.clearFailed) {
    // 0 is an unrecognised payload, not a small context.
    if (tokens > 0 && tokens < (state.rotateAt ?? plan.rotateAt)) state.clearFailed = false;
    return true;
  }
  return false;
}

/**
 * At a main-thread turn end: the handoff turn's end runs the code gate, whatever the model did in it.
 * Returns true when this turn end belonged to the rotation (the caller does nothing else with it).
 */
export async function rotationTurnEnd(
  p: Ports,
  state: ExecutorState,
  plan: RotationPlan,
): Promise<boolean> {
  if (!state.handoffTurnPending) return false;
  await finishRotation(p, state, plan, 'the handoff turn ended');
  return true;
}

/**
 * Prints `{"held":"<task>"|null}`: the inflight task whose manifest or heartbeat names argv[2] and whose pipeline
 * phase (written by `next-step`, AISDLC-1226) is not terminal. No heartbeat age is consulted.
 */
export const BUSY_SCRIPT =
  "const fs=require('fs'),p=require('path');const[d,n]=process.argv.slice(1);let h=null;try{const dir=p.join(d,'inflight');for(const f of fs.readdirSync(dir)){if(!f.endsWith('.dispatch.json'))continue;const id=f.slice(0,-14);let mf={},hb={};try{mf=JSON.parse(fs.readFileSync(p.join(dir,f),'utf8'))}catch(e){}try{hb=JSON.parse(fs.readFileSync(p.join(dir,id+'.state.json'),'utf8'))}catch(e){}if(hb.workerId!==n&&mf.workerId!==n)continue;if(hb.phase==='done'||hb.phase==='aborted')continue;h=id;break}}catch(e){}console.log(JSON.stringify({held:h}))";

/**
 * The one busy predicate (AISDLC-1124): the board names this worker as the holder of a task. Turn state is
 * not consulted, because a backgrounded developer ends the main turn at once. Null when nothing is held or
 * the board cannot be read.
 */
export async function heldTask(p: Ports, state: ExecutorState): Promise<string | null> {
  if (!p.runProcess || !state.name) return null;
  const dir = state.boardDir ?? '.ai-sdlc/dispatch';
  const r = await safe(() =>
    p.runProcess!({
      command: 'node',
      args: ['-e', BUSY_SCRIPT, dir, state.name!],
    }),
  );
  const out = String(((r.value ?? {}) as Any).stdout ?? '');
  try {
    const held = JSON.parse(out.trim().split('\n').pop() ?? '').held;
    return typeof held === 'string' && held ? held : null;
  } catch {
    return null;
  }
}

/** One module-store line per wake decision: the worker, the event and the reason. */
export async function logWake(
  p: Pick<Ports, 'storeGet' | 'storeSet'>,
  state: ExecutorState,
  event: string,
  decision: 'run' | 'skip',
  reason: string,
): Promise<void> {
  await log(
    p,
    `wake ${decision}: worker=${state.name ?? 'executor'} event=${event} reason=${reason}`,
  );
}

/**
 * The one rotation (OQ-1), run only once `handoff write` succeeded as code (AISDLC-1466): `clear` with the
 * role, resume command and last reply in `$.store`; on `{ drop }` or a throw, `compact` with the hierarchy
 * summary prompt; on a second failure, end the session so `cli-hierarchy up` starts a fresh one.
 * Returns the path taken.
 */
export async function rotate(
  p: Ports,
  state: ExecutorState,
  plan: RotationPlan = EXECUTOR_PLAN,
  reason = 'rotation',
): Promise<'clear' | 'compact' | 'exit'> {
  // AISDLC-1466: rotate runs only once the code-run `handoff write` succeeded, so the handoff is ok here.
  const handoffOk = true;
  // AISDLC-1464: one log line per attempt, so whether a module clear happened is on record.
  let refused = '';
  const record = (clearOk: boolean, fallback: RotationLogLine['fallback'], why: string) =>
    recordRotation(
      p,
      state,
      plan.role,
      handoffOk,
      clearOk,
      fallback,
      `${reason}; ${why}${refused}`,
    );
  // AISDLC-1704: a full plugin store refuses writes; that must not stop the clear.
  const store = async (value: unknown): Promise<void> => {
    const w = await safe(() => p.storeSet(ROTATION_KEY, value), 'p.storeSet');
    if (!w.ok) refused = `; plugin store write refused: ${w.error?.slice(0, 200)}`;
  };
  const carried = {
    role: plan.role,
    resume: plan.resume,
    lastReply: state.lastReply,
    replyAsArgs: plan.replyAsArgs === true,
    at: Date.now(),
  };
  state.carried = carried;
  await store(carried);
  state.resumePending = true;
  state.pendingRotate = false;
  if (ran(await safe(() => p.runCommand({ command: 'clear' })))) {
    // AISDLC-1575: rotation state does not survive a clear; the next session measures and decides afresh.
    state.handoffTurnPending = false;
    state.handoffTurnDeadline = undefined;
    state.ceilingArmed = false;
    state.handoffFile = undefined;
    state.sessionEpoch = (state.sessionEpoch ?? 0) + 1;
    await log(p, 'rotated with clear');
    await record(true, 'none', 'cleared');
    state.lastTokens = undefined;
    return 'clear';
  }
  if (ran(await safe(() => p.compact({ instructions: plan.summary })))) {
    await store(null);
    state.carried = undefined;
    state.resumePending = false;
    await log(p, 'clear refused; rotated with compact');
    await record(false, 'compact', 'clear refused, compacted');
    return 'compact';
  }
  await store(null);
  state.carried = undefined;
  state.resumePending = false;
  await log(p, 'clear and compact refused; ending the session for cli-hierarchy up');
  await record(false, 'exit', 'clear and compact refused, ending the session');
  await safe(() => p.runCommand({ command: 'exit' }));
  return 'exit';
}

/** A rotation is a wake of the clear path: it never starts while the board names this worker as holder. */
async function rotateUnlessHeld(p: Ports, state: ExecutorState, event: string): Promise<void> {
  const held = await heldTask(p, state);
  if (held) {
    state.pendingRotate = true;
    await logWake(p, state, `rotate(${event})`, 'skip', `board holds ${held}`);
    return;
  }
  await beginRotation(p, state, EXECUTOR_PLAN);
}

/**
 * Run the resume command in the fresh session after a mod-run clear. `session.start` does not fire after
 * that clear (three live runs), so this runs from the first hook of the new session that does fire
 * (`turn.start`, `session.measure`, `session.receive`) and from `session.start` if a host ever fires it.
 */
export async function resumeAfterClear(p: Ports, state: ExecutorState): Promise<void> {
  if (!state.resumePending) return;
  state.resumePending = false;
  const carried = (state.carried ?? (await safe(() => p.storeGet(ROTATION_KEY))).value) as Any;
  state.carried = undefined;
  await safe(() => p.storeSet(ROTATION_KEY, null));
  if (!carried?.resume || Date.now() - Number(carried.at ?? 0) > ROTATION_TTL_MS) return;
  state.lastReply = String(carried.lastReply ?? '');
  const resume: { command: string; args?: string } = { command: carried.resume };
  if (carried.replyAsArgs && state.lastReply) {
    resume.args = `last-reply: ${state.lastReply.slice(0, LAST_REPLY_MAX_CHARS)}`;
  }
  const r = await safe(() => p.runCommand(resume));
  if (ran(r)) state.turnInFlight = true;
  else await log(p, `resume after clear refused: ${JSON.stringify(r.value ?? null)}`);
}

/**
 * RFC-0059: a spawned executor has `AI_SDLC_EXECUTOR_TASK` set at launch and serves that one task. Run the
 * executor command at session start instead of waiting for an `enqueue` wake; `executor-start` reads the
 * variable and claims exactly that task.
 *
 * AISDLC-1730: `launched` means the launcher gave the session that command as its first prompt, so it is
 * not run a second time; the turn counts as in flight.
 */
export async function startPinnedTask(
  p: Ports,
  state: ExecutorState,
  taskId: string,
  launched = false,
): Promise<void> {
  if (launched) {
    await logWake(p, state, 'session.start', 'skip', `launch prompt starts ${taskId}`);
    state.turnInFlight = true;
    return;
  }
  const held = await heldTask(p, state);
  if (held) {
    await logWake(p, state, 'session.start', 'skip', `board holds ${held}`);
    return;
  }
  const r = await safe(() => p.runCommand({ command: RESUME_COMMAND }));
  if (ran(r)) {
    await logWake(p, state, 'session.start', 'run', `pinned ${taskId}`);
    state.turnInFlight = true;
  } else await log(p, `start for ${taskId} refused: ${JSON.stringify(r.value ?? null)}`);
}

/** True while a main-loop turn runs (set at a wake or `turn.start`, cleared at `turn.complete`). */
function taskRunning(state: ExecutorState): boolean {
  return state.turnInFlight === true;
}

/**
 * AISDLC-1517: true (after one log line) when `text` is an `enqueue` or `rotate` control line from a sender that
 * is not a dispatch session of this session's own roster, whatever its name looks like. The line is dropped.
 */
export async function refusedControl(
  p: Ports,
  state: ExecutorState,
  role: string,
  sender: string,
  text: string,
): Promise<boolean> {
  const word = /^(enqueue|rotate)\b/i.exec(text)?.[1]?.toLowerCase();
  if (!word) return false;
  if (await isRosterDispatch(p.runProcess, state, sender)) return false;
  await log(
    p,
    `${role}: ${word} from ${sender} refused: it is not a dispatch session of this roster`,
  );
  return true;
}

/** Event handlers, called by the module's single registration point (register.tsx) for the armed role. */
export async function executorSessionReceive(
  state: ExecutorState,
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
    const text = innerText(raw);
    // AISDLC-1464: a bare control word with no sender is framework text, never an operator answer.
    if (!sender && CONTROL_WORD.test(text)) {
      await log(
        p,
        'executor: a rotate with no dispatch sender was dropped, not shown to the model',
      );
      return { consumed: 'hierarchy:unsent-control' };
    }
    if (!DISPATCH_NAME.test(sender)) return next(e);
    if (await refusedControl(p, state, 'executor', sender, text)) {
      return { consumed: 'hierarchy:refused-control' };
    }
    if (/^enqueue\b/i.test(text)) {
      const held = await heldTask(p, state);
      if (held) {
        await logWake(p, state, 'enqueue', 'skip', `board holds ${held}`);
      } else if (!taskRunning(state)) {
        const r = await safe(() => p.runCommand({ command: RESUME_COMMAND }));
        if (ran(r)) {
          await logWake(p, state, 'enqueue', 'run', 'board holds nothing');
          state.turnInFlight = true;
        } else await log(p, `wake refused: ${JSON.stringify(r.value ?? null)}`);
      } else {
        await logWake(p, state, 'enqueue', 'skip', 'turn state says a task runs');
      }
      return { consumed: 'hierarchy:enqueue' };
    }
    if (/^rotate\b/i.test(text)) {
      // AISDLC-1121: a rotate wake is a signal, never a prompt; consume it and act deterministically.
      // AISDLC-1466: a new request retries a handoff write that failed (the ceiling is disarmed).
      state.ceilingArmed = false;
      state.clearFailed = false;
      if (taskRunning(state) || state.handoffTurnPending) {
        state.pendingRotate = true;
        await logWake(p, state, 'rotate', 'skip', 'turn state says a task runs; rotate at its end');
      } else {
        await rotateUnlessHeld(p, state, 'wake');
        await logWake(p, state, 'rotate', 'run', 'no task running');
      }
      return { consumed: 'hierarchy:rotate' };
    }
    if (STATUS_NOISE.test(text)) return { consumed: 'hierarchy:status' };
    return next(e);
  };
  return handle().catch(() => next(e));
}

export async function executorTurnStart(
  state: ExecutorState,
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
  if (!e?.agentId) {
    state.turnInFlight = true;
  }
  return next(e);
}

export async function executorTurnComplete(
  state: ExecutorState,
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
  // A subagent's own turn.complete never ends the main thread's turn.
  if (e?.agentId) return next(e);
  state.turnInFlight = false;
  // AISDLC-1466: the handoff turn's end runs the code gate; nothing else happens on it.
  if (await rotationTurnEnd(p, state, EXECUTOR_PLAN)) return next(e);
  const reply = String(e?.text ?? e?.reply ?? '');
  if (reply) state.lastReply = reply;
  // The turn boundary ends the task for the wake predicate, so a pending threshold rotation fires here
  // (rotateUnlessHeld still defers while the board holds a claim); an idle executor takes the next wake.
  if (state.pendingRotate) await rotateUnlessHeld(p, state, 'turn.complete');
  return next(e);
}

export async function executorSessionMeasure(
  state: ExecutorState,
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
  if (await rotationOnMeasure(p, state, EXECUTOR_PLAN, tokens)) return next(e);
  if (tokens >= (state.rotateAt ?? ROTATE_AT_TOKENS)) {
    if (taskRunning(state)) state.pendingRotate = true;
    else await rotateUnlessHeld(p, state, 'session.measure');
  }
  return next(e);
}
