/**
 * `cli-hierarchy handoff write|read` (AISDLC-766): a handoff file for every
 * hierarchy session that is generated from board and catalog state, never from
 * prose, so a session can be cleared at any instant and resume from the file.
 *
 * Files:
 *  - dispatch and executors: `<board-dir>/handoff/<session-name>.md`
 *  - planner: the dated memory file `<repo>/.claude/memory/project_planner_handoff_YYYY_MM_DD.md`
 *
 * The generated block sits between two marker comments and carries a hash of the
 * state it was generated from. Text outside the markers (the planner's own notes)
 * is kept on every rewrite. `read` recomputes the hash first: a file whose hash
 * no longer matches the live state is regenerated before it is returned, so a stale
 * file is never read as current.
 *
 * `write` can also record the session's `## RESUME HERE` text (AISDLC-1718), so a session
 * whose working directory is a task worktree never edits the main checkout's file itself.
 */

import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { now as clock } from '../clock.js';
import { listBoard, readInflightManifest, type BoardEntry } from '../dispatch/board.js';
import { listRulings, type BoardRuling } from '../dispatch/ruling.js';
import { WORK_ITEM_ID_SOURCE } from '../dispatch/work-item-id.js';
import { listDecisions } from '../decisions/projection.js';
import { listInflight } from './inflight.js';
import { readRoster } from './roster.js';
import { renderTranscriptSection, type TranscriptSource } from './transcript-recall.js';
import type { HierarchyRole } from './types.js';

export const HANDOFF_BEGIN = '<!-- ai-sdlc-handoff:begin -->';
export const HANDOFF_END = '<!-- ai-sdlc-handoff:end -->';
const HASH_RE = /<!-- state-hash: ([0-9a-f]{64}) -->/;

/** The command each role runs to resume after a clear. */
export const RESUME_COMMANDS: Record<HierarchyRole, string> = {
  planner: '/ai-sdlc:planner',
  'operator-dispatch': '/ai-sdlc operator-dispatch',
  executor: '/ai-sdlc executor',
};

/** The live state a handoff is generated from. */
export interface HandoffState {
  roster: { name: string; role: string; status: string }[];
  board: BoardEntry[];
  inflight: { taskId: string; workerId?: string }[];
  openDecisions: { id: string; lifecycle: string; summary: string }[];
  /** Planner rulings in force on the board (AISDLC-903). */
  rulings: BoardRuling[];
  /** The newest {@link LEDGER_RENDER_LIMIT} outward actions, newest first (AISDLC-1049). */
  ledger?: LedgerEntry[];
  /** Asks with no later `settled` or `dropped` entry for the same ref, oldest first, from the whole ledger (AISDLC-1163). */
  pendingAsks?: LedgerEntry[];
  /** Planner only: proposed tasks not yet filed or dropped, oldest first (AISDLC-1774). */
  unfiled?: LedgerEntry[];
  /** Body of the `## Transcript` section: paths plus the pre-clear digest (AISDLC-1132). */
  transcript?: string;
}

/** Kinds of outward action a session can record. */
export const LEDGER_KINDS = [
  'filed',
  'commented',
  'opened',
  'closed',
  'sent',
  'asked',
  'settled',
  'dropped',
  'task-proposed',
] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

/** The reasons only the operator can answer an ask (AISDLC-1798). */
export const OPERATOR_ONLY_REASONS = [
  'legal',
  'money',
  'credentials',
  'identity',
  'outward-post',
] as const;
export type OperatorOnlyReason = (typeof OPERATOR_ONLY_REASONS)[number];

/** One line of the append-only outward-action ledger. */
export interface LedgerEntry {
  at: string;
  role: string;
  kind: LedgerKind;
  /** Link of an outward action; empty for the kinds that carry `ref`. */
  url: string;
  /**
   * Free key of an ask or a proposed task (a draft path, `DEC-NNNN`). `settled` (answered or filed)
   * and `dropped` (no longer wanted) close the `asked` and `task-proposed` entries with the same ref.
   */
  ref?: string;
  summary?: string;
  /** `asked` only: why only the operator can answer. Absent on entries written before AISDLC-1798. */
  operatorOnly?: OperatorOnlyReason;
}

/** How many ledger lines the generated block renders. */
export const LEDGER_RENDER_LIMIT = 20;

/** Age past which the default `read` view only counts an open ask (AISDLC-1535). */
export const ASK_SUMMARY_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Inputs of {@link writeHandoff} / {@link readHandoff}. */
export interface HandoffOptions {
  role: HierarchyRole;
  /** Roster name of the session; defaults to the role name. */
  name?: string;
  boardDir: string;
  now?: () => Date;
  /** Overrides the file location (tests). */
  file?: string;
  /**
   * Planner only (AISDLC-1575): the dated handoff path decided once for a rotation (`handoff mark`
   * records it). It replaces the clock-derived name, so midnight UTC between the routine and the
   * write cannot move the write to another file. Must be a dated planner handoff in the memory dir.
   */
  pin?: string;
  /** Planner only: roll older notes into `<basename>_archive.md` (default true; AISDLC-933). */
  archive?: boolean;
  /** Where the session's transcripts live; absent omits the `## Transcript` section (AISDLC-1132). */
  transcript?: TranscriptSource;
  /** write: text that replaces the file's `## RESUME HERE` block (AISDLC-1718); absent keeps it. */
  resume?: string;
}

/** Result of a write or read. */
export interface HandoffResult {
  file: string;
  stateHash: string;
  /** read: the file was missing or stale and was regenerated first. */
  regenerated: boolean;
  content: string;
  /** The state `content`'s generated block was rendered from. */
  state: HandoffState;
  /** write: older notes blocks and loose prose moved to the archive file. */
  archivedBlocks?: number;
  archiveFile?: string;
}

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function repoRootOf(boardDir: string): string {
  // <repo>/.ai-sdlc/dispatch -> <repo>
  return path.resolve(boardDir, '..', '..');
}

/** Collect the live state. Never throws on a missing catalog. */
export function collectHandoffState(
  boardDir: string,
  now: () => Date = clock,
  ledgerFile?: string,
  transcript?: string,
): HandoffState {
  let roster: HandoffState['roster'];
  try {
    roster = readRoster(boardDir).sessions.map((s) => ({
      name: s.name,
      role: s.role,
      status: s.status,
    }));
  } catch {
    roster = [];
  }
  roster.sort((a, b) => a.name.localeCompare(b.name));
  const board = listBoard(boardDir, now)
    .map((e) => ({ ...e }))
    .sort(
      (a, b) =>
        a.state.localeCompare(b.state) || a.taskId.localeCompare(b.taskId, 'en', { numeric: true }),
    );
  let openDecisions: HandoffState['openDecisions'];
  try {
    openDecisions = listDecisions({ workDir: repoRootOf(boardDir) })
      .decisions.filter((d) => ['proposed', 'open', 'deferred'].includes(d.status.lifecycle))
      .map((d) => ({
        id: d.metadata.id,
        lifecycle: d.status.lifecycle,
        summary: String(d.spec.summary ?? '').slice(0, 160),
      }));
  } catch {
    openDecisions = [];
  }
  const inflight = listInflight(boardDir).map((i) => {
    const workerId = i.workerId ?? readInflightManifest(boardDir, i.taskId)?.workerId;
    return { taskId: i.taskId, ...(workerId ? { workerId } : {}) };
  });
  return {
    roster,
    board,
    inflight,
    openDecisions,
    rulings: listRulings(boardDir),
    ledger: ledgerFile ? readLedger(ledgerFile, LEDGER_RENDER_LIMIT) : [],
    pendingAsks: ledgerFile ? pendingAsks(readLedger(ledgerFile, Infinity)) : [],
    ...unfiledState(ledgerFile),
    ...(transcript === undefined ? {} : { transcript }),
  };
}

/** Path of the per-role ledger, next to the handoff file (AISDLC-1049). */
export function ledgerPath(opts: HandoffOptions, now: Date = clock()): string {
  const dir = path.dirname(handoffPath(opts, now));
  return path.join(dir, `handoff_ledger_${opts.role}.jsonl`);
}

/** The newest `limit` ledger entries, newest first. Malformed lines are skipped. */
export function readLedger(file: string, limit: number): LedgerEntry[] {
  if (!existsSync(file)) return [];
  const out: LedgerEntry[] = [];
  for (const line of readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as LedgerEntry;
      if (e && typeof e.url === 'string' && typeof e.kind === 'string') out.push(e);
    } catch {
      // skip a damaged line; the file is never rewritten
    }
  }
  return out.slice(-limit).reverse();
}

/** `asked` entries with no later `settled` or `dropped` for the same ref. Takes newest-first entries; returns oldest first. */
export function pendingAsks(newestFirst: LedgerEntry[]): LedgerEntry[] {
  const closed = new Set<string>();
  const open: LedgerEntry[] = [];
  for (const e of newestFirst) {
    if ((e.kind === 'settled' || e.kind === 'dropped') && e.ref) closed.add(e.ref);
    else if (e.kind === 'asked' && e.ref && !closed.has(e.ref)) open.push(e);
  }
  return open.reverse();
}

/**
 * `task-proposed` entries with no later `settled` or `dropped` for the same ref (AISDLC-1774). One
 * entry per ref, with the date it was first proposed and the newest title. Takes newest-first
 * entries; returns oldest first.
 */
export function openProposals(newestFirst: LedgerEntry[]): LedgerEntry[] {
  const open = new Map<string, LedgerEntry>();
  for (const e of [...newestFirst].reverse()) {
    if (!e.ref) continue;
    if (e.kind === 'settled' || e.kind === 'dropped') open.delete(e.ref);
    else if (e.kind === 'task-proposed') {
      open.set(e.ref, { ...e, at: open.get(e.ref)?.at ?? e.at });
    }
  }
  return [...open.values()];
}

/** The planner's open proposed tasks, oldest first. */
export function readOpenProposals(boardDir: string, now: Date = clock()): LedgerEntry[] {
  return openProposals(readLedger(ledgerPath({ role: 'planner', boardDir }, now), Infinity));
}

/** The `unfiled` state field, only when something is open. */
function unfiledState(ledgerFile: string | undefined): Pick<HandoffState, 'unfiled'> {
  const open = ledgerFile ? openProposals(readLedger(ledgerFile, Infinity)) : [];
  return open.length ? { unfiled: open } : {};
}

/** A task or decision id, which `settled` must name to close a proposed task. */
const OUTCOME_ID_RE = new RegExp(`\\b${WORK_ITEM_ID_SOURCE}\\b`, 'i');

/** The validated `--operator-only` value of an ask; anything else is refused with the other ways. */
function operatorOnlyReason(value: string | undefined): OperatorOnlyReason {
  const found = OPERATOR_ONLY_REASONS.find((r) => r === value);
  if (found) return found;
  throw new Error(
    `--kind asked needs --operator-only <${OPERATOR_ONLY_REASONS.join('|')}>. ` +
      'If none applies, do not ask: (1) class (a): do it or file it now; ' +
      '(2) class (b): open a decision that takes the recommended option when its timebox lapses ' +
      '(cli-decisions add --timebox PT10H --autonomous-fallback <id>); ' +
      '(3) only for what the operator alone can do: record the ask with --operator-only.',
  );
}

/** Append one outward action to the role's ledger. Refuses an unknown kind. */
export function noteLedger(
  opts: HandoffOptions,
  entry: { kind: string; url?: string; ref?: string; summary?: string; operatorOnly?: string },
): { file: string; entry: LedgerEntry } {
  if (!(LEDGER_KINDS as readonly string[]).includes(entry.kind)) {
    throw new Error(`invalid --kind '${entry.kind}'; allowed: ${LEDGER_KINDS.join(', ')}`);
  }
  const askKind = ['asked', 'settled', 'dropped', 'task-proposed'].includes(entry.kind);
  if (entry.kind === 'task-proposed' && opts.role !== 'planner')
    throw new Error('--kind task-proposed is recorded by --role planner only');
  const url = entry.url ?? '';
  const ref = entry.ref ?? '';
  if (askKind) {
    if (!ref.trim()) throw new Error(`--ref is required for --kind ${entry.kind}`);
    if (['asked', 'task-proposed'].includes(entry.kind) && !entry.summary?.trim())
      throw new Error(`--summary is required for --kind ${entry.kind}`);
  } else if (!url.trim()) throw new Error('--url is required');
  const operatorOnly = entry.kind === 'asked' ? operatorOnlyReason(entry.operatorOnly) : undefined;
  const at = (opts.now ?? clock)();
  const file = ledgerPath(opts, at);
  if (
    entry.kind === 'settled' &&
    !OUTCOME_ID_RE.test(entry.summary ?? '') &&
    openProposals(readLedger(file, Infinity)).some((p) => p.ref === ref)
  )
    throw new Error(`'${ref}' is a proposed task: --summary must name the task or decision id`);
  const line: LedgerEntry = {
    at: at.toISOString(),
    role: opts.role,
    kind: entry.kind as LedgerKind,
    url: askKind ? '' : url,
    ...(askKind ? { ref } : {}),
    ...(entry.summary ? { summary: entry.summary } : {}),
    ...(operatorOnly ? { operatorOnly } : {}),
  };
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(line) + '\n', 'utf-8');
  return { file, entry: line };
}

/** Hash of the state; identical state always gives the identical hash. */
export function hashHandoffState(state: HandoffState): string {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

function nextAction(role: HierarchyRole, name: string, state: HandoffState): string {
  const held = state.inflight.find((i) => i.workerId === name);
  if (role === 'executor') {
    return held
      ? `You hold ${held.taskId}. Continue it with \`/ai-sdlc execute ${held.taskId}\`; do not claim another task.`
      : 'You hold no task. Run `cli-hierarchy executor-start` and take the task it returns.';
  }
  if (role === 'operator-dispatch') {
    return 'Run one `cli-hierarchy tick` and send the reports and escalations it prints.';
  }
  return 'Read the roster, briefs and open decisions below, then continue from the first open item.';
}

function askLine(e: LedgerEntry): string {
  return `- ${e.at} ${e.ref}${e.summary ? ` (${e.summary})` : ''}${reasonTag(e)}`;
}

function reasonTag(e: LedgerEntry): string {
  return e.operatorOnly ? ` [operator-only: ${e.operatorOnly}]` : '';
}

/**
 * Pending asks of the default `read` view (AISDLC-1535): the newest `asked` entry per ref, and
 * one count line for the refs whose newest entry is older than {@link ASK_SUMMARY_AGE_MS}.
 */
function briefAskLines(oldestFirst: LedgerEntry[], now: Date): string[] {
  const newest = new Map<string | undefined, LedgerEntry>();
  for (const e of oldestFirst) {
    newest.delete(e.ref);
    newest.set(e.ref, e);
  }
  const all = [...newest.values()];
  const recent = all.filter((e) => !(now.getTime() - Date.parse(e.at) > ASK_SUMMARY_AGE_MS));
  const older = all.length - recent.length;
  return [
    ...recent.map(askLine),
    ...(older ? [`- ${older} older asks (handoff read --full lists them)`] : []),
  ];
}

/** Open proposed tasks: all of them in the file, a count in the default `read` view. */
function unfiledLines(state: HandoffState, brief: boolean): string[] {
  if (!state.unfiled?.length) return [];
  return [
    '',
    '## Unfiled tasks',
    ...(brief
      ? [`- ${state.unfiled.length} open (orient lists the oldest; handoff read --full all)`]
      : state.unfiled.map(askLine)),
  ];
}

/** The history sections only the written file and `read --full` carry. */
function historyLines(state: HandoffState): string[] {
  return [
    '',
    '## Outward actions',
    ...(state.ledger?.length
      ? state.ledger.map(
          (e) =>
            `- ${e.at} ${e.kind} ${e.url || e.ref || ''}${e.summary ? ` (${e.summary})` : ''}${reasonTag(e)}`,
        )
      : ['- (none)']),
    ...(state.transcript === undefined ? [] : ['', '## Transcript', state.transcript]),
  ];
}

/**
 * Render the generated block for a role from the live state. With `briefAt` it renders the default
 * `read` view as of that time: trimmed asks, no outward actions and no transcript (AISDLC-1535).
 */
export function renderHandoff(
  role: HierarchyRole,
  name: string,
  state: HandoffState,
  generatedAt: string,
  briefAt?: Date,
): string {
  const hash = hashHandoffState(state);
  const byState = (s: string): BoardEntry[] => state.board.filter((e) => e.state === s);
  const ids = (es: BoardEntry[]): string =>
    es.length ? es.map((e) => e.taskId).join(', ') : '(none)';
  const queue = byState('queue');
  const lines = [
    HANDOFF_BEGIN,
    `<!-- state-hash: ${hash} -->`,
    `# Handoff: ${name} (${role})`,
    '',
    `Generated ${generatedAt} by \`cli-hierarchy handoff write\` from board and catalog state.`,
    `Resume command: \`${RESUME_COMMANDS[role]}\``,
    '',
    '## Next action',
    nextAction(role, name, state),
    '',
    '## Roster',
    ...(state.roster.length
      ? state.roster.map((s) => `- ${s.name} (${s.role}, ${s.status})`)
      : ['- (empty)']),
    '',
    '## Board',
    `- Queue, eligible: ${ids(queue.filter((e) => e.eligible))}`,
    `- Queue, held: ${
      queue.filter((e) => !e.eligible).length
        ? queue
            .filter((e) => !e.eligible)
            .map((e) => `${e.taskId} (${e.reason ?? 'held'})`)
            .join(', ')
        : '(none)'
    }`,
    `- Inflight: ${
      state.inflight.length
        ? state.inflight.map((i) => `${i.taskId}${i.workerId ? ` (${i.workerId})` : ''}`).join(', ')
        : '(none)'
    }`,
    `- Blocked: ${ids(byState('blocked'))}`,
    `- Done: ${byState('done').length}; failed: ${ids(byState('failed'))}`,
    '',
    '## Open decisions',
    ...(state.openDecisions.length
      ? state.openDecisions.map((d) => `- ${d.id} [${d.lifecycle}] ${d.summary}`)
      : ['- (none)']),
    ...(role === 'operator-dispatch'
      ? [
          '',
          '## Rulings in force',
          ...(state.rulings.length
            ? state.rulings.map(
                (r) =>
                  `- ${r.taskId}: ${r.text} (until: ${r.until ?? '(none)'}; by: ${r.by ?? '(unknown)'}; at: ${r.at})`,
              )
            : ['- (none)']),
        ]
      : []),
    '',
    '## Pending asks',
    ...(state.pendingAsks?.length
      ? briefAt
        ? briefAskLines(state.pendingAsks, briefAt)
        : state.pendingAsks.map(askLine)
      : ['- (none)']),
    ...unfiledLines(state, briefAt !== undefined),
    ...(briefAt ? [] : historyLines(state)),
    HANDOFF_END,
  ];
  return lines.join('\n') + '\n';
}

/** Path of the handoff file for a role and session. */
export function handoffPath(opts: HandoffOptions, now: Date): string {
  if (opts.file) return opts.file;
  const name = opts.name ?? opts.role;
  if (!SAFE_NAME.test(name)) throw new Error(`'${name}' is not a valid session name`);
  if (opts.role === 'planner') {
    const dir = path.join(repoRootOf(opts.boardDir), '.claude', 'memory');
    if (opts.pin) {
      if (path.dirname(opts.pin) !== dir || !PLANNER_HANDOFF_RE.test(path.basename(opts.pin)))
        throw new Error(`'${opts.pin}' is not a planner handoff file under ${dir}`);
      return opts.pin;
    }
    const stamp = now.toISOString().slice(0, 10).replace(/-/g, '_');
    return path.join(dir, `project_planner_handoff_${stamp}.md`);
  }
  return path.join(opts.boardDir, 'handoff', `${name}.md`);
}

const PLANNER_HANDOFF_RE = /^project_planner_handoff_[0-9_]+\.md$/;

/** The newest earlier dated planner handoff, whose text outside the markers a new day's file inherits. */
export function newestPlannerHandoff(file: string, opts: HandoffOptions): string | undefined {
  if (opts.role !== 'planner' || opts.file) return undefined;
  const dir = path.dirname(file);
  if (!existsSync(dir)) return undefined;
  const newest = readdirSync(dir)
    .filter((f) => PLANNER_HANDOFF_RE.test(f))
    .sort()
    .pop();
  return newest ? path.join(dir, newest) : undefined;
}

/** Make `MEMORY.md` list the given handoff file, replacing any earlier dated handoff entry. */
function pointMemoryIndexAt(file: string): void {
  const index = path.join(path.dirname(file), 'MEMORY.md');
  const base = path.basename(file);
  const current = existsSync(index) ? readFileSync(index, 'utf-8') : '';
  const lines = current.split('\n');
  const at = lines.findIndex((l) => /\(project_planner_handoff_[0-9_]+\.md\)/.test(l));
  if (at !== -1) {
    lines[at] = lines[at]!.replace(/\(project_planner_handoff_[0-9_]+\.md\)/, `(${base})`);
  } else if (current.includes(base)) {
    return;
  } else {
    const head = current.replace(/\s*$/, '');
    lines.splice(
      0,
      lines.length,
      ...(head ? head.split('\n') : []),
      `- [Planner handoff](${base}) - generated by \`cli-hierarchy handoff write\`; READ FIRST`,
      '',
    );
  }
  const out = lines.join('\n');
  if (out !== current) writeFileSync(index, out, 'utf-8');
}

/** One begin/end marker pair; `end` is the offset just past the end marker. */
export interface HandoffMarkerPair {
  start: number;
  end: number;
}

/** A begin or end marker with no partner. */
export interface UnpairedHandoffMarker {
  index: number;
  marker: typeof HANDOFF_BEGIN | typeof HANDOFF_END;
}

/**
 * Every generated-block marker in `content` (AISDLC-1490), in order. An end marker closes the
 * nearest open begin marker; an end marker with no open begin, and a begin marker followed by
 * another begin or by nothing, are unpaired. `splice` and the RESUME proof both read markers
 * through this one function, so they agree on what is generated.
 */
export function findHandoffMarkers(content: string): {
  pairs: HandoffMarkerPair[];
  unpaired: UnpairedHandoffMarker[];
} {
  const pairs: HandoffMarkerPair[] = [];
  const unpaired: UnpairedHandoffMarker[] = [];
  let open = -1;
  let at = 0;
  for (;;) {
    const b = content.indexOf(HANDOFF_BEGIN, at);
    const e = content.indexOf(HANDOFF_END, at);
    if (b === -1 && e === -1) break;
    if (b !== -1 && (e === -1 || b < e)) {
      if (open !== -1) unpaired.push({ index: open, marker: HANDOFF_BEGIN });
      open = b;
      at = b + HANDOFF_BEGIN.length;
    } else {
      if (open === -1) unpaired.push({ index: e, marker: HANDOFF_END });
      else pairs.push({ start: open, end: e + HANDOFF_END.length });
      open = -1;
      at = e + HANDOFF_END.length;
    }
  }
  if (open !== -1) unpaired.push({ index: open, marker: HANDOFF_BEGIN });
  unpaired.sort((x, y) => x.index - y.index);
  return { pairs, unpaired };
}

/** Every marker range (pairs and unpaired markers), sorted by offset. */
function markerCuts(content: string): { from: number; to: number; pair: boolean }[] {
  const { pairs, unpaired } = findHandoffMarkers(content);
  return [
    ...pairs.map((p) => ({ from: p.start, to: p.end, pair: true })),
    ...unpaired.map((u) => ({ from: u.index, to: u.index + u.marker.length, pair: false })),
  ].sort((a, b) => a.from - b.from);
}

/**
 * `content` with every generated block and stray marker taken out. Each cut leaves a line break
 * when the text on both sides would otherwise share a line, so a heading glued to a marker starts
 * its own line. `firstPairAt` is the offset in the result where the first generated block was.
 */
export function stripHandoffMarkers(content: string): { text: string; firstPairAt: number } {
  let text = '';
  let pos = 0;
  let firstPairAt = -1;
  for (const cut of markerCuts(content)) {
    text += content.slice(pos, cut.from);
    const first = cut.pair && firstPairAt === -1;
    if (first) firstPairAt = text.length;
    let to = cut.to;
    const lineStart = text === '' || text.endsWith('\n');
    const nextIsBreak = /^\r?\n/.exec(content.slice(to));
    if (lineStart && nextIsBreak && !first) {
      // A marker or extra block on its own line: drop the line break with it.
      to += nextIsBreak[0].length;
    } else if (!lineStart && to < content.length && !nextIsBreak) {
      text += '\n';
    }
    pos = to;
  }
  text += content.slice(pos);
  return { text, firstPairAt };
}

/**
 * Every place the file departs from "exactly one generated block": a second (or later) block and
 * each unpaired marker, with its 1-based line. Empty for a well-formed file.
 */
export function handoffMarkerProblems(content: string): string[] {
  const { pairs, unpaired } = findHandoffMarkers(content);
  const lineOf = (i: number): number => content.slice(0, i).split('\n').length;
  const problems: { at: number; text: string }[] = [
    ...pairs.slice(1).map((p) => ({
      at: p.start,
      text: `extra generated block at line ${lineOf(p.start)}`,
    })),
    ...unpaired.map((u) => ({
      at: u.index,
      text: `unpaired ${u.marker === HANDOFF_BEGIN ? 'begin' : 'end'} marker at line ${lineOf(u.index)}`,
    })),
  ];
  return problems.sort((a, b) => a.at - b.at).map((p) => p.text);
}

function splice(existing: string | undefined, block: string): string {
  if (!existing) return block;
  const { text, firstPairAt } = stripHandoffMarkers(existing);
  if (firstPairAt === -1) {
    const fm = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
    const at = fm ? fm[0].length : 0;
    const rest = text.slice(at).replace(/^\s+/, '');
    return (
      text.slice(0, at) +
      (at && !text.slice(0, at).endsWith('\n') ? '\n' : '') +
      block +
      (rest ? '\n' + rest : '')
    );
  }
  const after = text.slice(firstPairAt);
  // AISDLC-1490: the end marker is always followed by a line break.
  return text.slice(0, firstPairAt) + block.trimEnd() + (/^\r?\n/.test(after) ? '' : '\n') + after;
}

const RESUME_HEADING_RE = /^## RESUME HERE\b/;

/**
 * Keep one current notes block (AISDLC-933). Splits `text` into frontmatter, loose prose
 * before the generated block (an optional leading `# ` title line stays as header), the
 * generated block, and the text after it. Prose before the block and every `## RESUME HERE`
 * section but the last one come back as `archived`; the rest stays in `kept`.
 */
export function rollArchive(text: string): { kept: string; archived: string[] } {
  const start = text.indexOf(HANDOFF_BEGIN);
  const end = text.indexOf(HANDOFF_END);
  if (start === -1 || end === -1 || end < start) return { kept: text, archived: [] };
  const fm = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  const fmLen = fm && fm[0].length <= start ? fm[0].length : 0;
  const archived: string[] = [];
  let before = text.slice(fmLen, start);
  let header = '';
  const title = /^\s*# [^\n]*\n/.exec(before);
  if (title) {
    header = title[0].replace(/^\s+/, '');
    before = before.slice(title[0].length);
  }
  if (before.trim()) archived.push(before.trim());
  const blockEnd = end + HANDOFF_END.length;
  const after = text.slice(blockEnd);
  const lines = after.split('\n');
  const sections: { from: number; to: number }[] = [];
  let open = -1;
  lines.forEach((line, i) => {
    if (/^## /.test(line)) {
      if (open !== -1) sections.push({ from: open, to: i });
      open = RESUME_HEADING_RE.test(line) ? i : -1;
    }
  });
  if (open !== -1) sections.push({ from: open, to: lines.length });
  const drop = new Set<number>();
  for (const sec of sections.slice(0, -1)) {
    archived.push(lines.slice(sec.from, sec.to).join('\n').trim());
    for (let i = sec.from; i < sec.to; i++) drop.add(i);
  }
  const keptAfter = lines.filter((_, i) => !drop.has(i)).join('\n');
  if (!archived.length) return { kept: text, archived };
  const kept =
    text.slice(0, fmLen) +
    header +
    text.slice(start, blockEnd) +
    keptAfter.replace(/\n{3,}/g, '\n\n');
  return { kept, archived };
}

/**
 * The one `## RESUME HERE` section holding `text` (AISDLC-1718). A leading heading of its own is
 * dropped, deeper `## ` headings are demoted so they cannot end the section, and generated-block
 * markers are removed so the text is never read as a generated block.
 */
function resumeSection(text: string): string {
  const body = stripHandoffMarkers(text)
    .text.trim()
    .replace(/^## RESUME HERE\b[^\n]*/, '')
    .replace(/^## /gm, '### ')
    .trim();
  if (!body) throw new Error('the RESUME HERE text is empty');
  return `## RESUME HERE\n${body}\n`;
}

/** `text` without its `## RESUME HERE` sections, each up to the next `## ` heading. */
function withoutResumeSections(text: string): string {
  let skipping = false;
  return text
    .split('\n')
    .filter((line) => {
      if (/^## /.test(line)) skipping = RESUME_HEADING_RE.test(line);
      return !skipping;
    })
    .join('\n');
}

/**
 * Put `section` at the end of a spliced file. With `keepOld` the earlier RESUME sections stay for
 * {@link rollArchive} to move to the planner's archive; otherwise they are removed.
 */
function replaceResume(content: string, section: string, keepOld: boolean): string {
  const pair = findHandoffMarkers(content).pairs[0]!;
  const drop = keepOld ? (t: string): string => t : withoutResumeSections;
  const head = drop(content.slice(0, pair.start));
  const tail = drop(content.slice(pair.end)).trimEnd();
  return `${head}${content.slice(pair.start, pair.end)}${tail}\n\n${section}`;
}

/** Generate the handoff from live state and write it. */
export function writeHandoff(opts: HandoffOptions): HandoffResult {
  const now = (opts.now ?? clock)();
  const name = opts.name ?? opts.role;
  const file = handoffPath(opts, now);
  const state = collectHandoffState(
    opts.boardDir,
    () => now,
    ledgerPath(opts, now),
    opts.transcript ? renderTranscriptSection(opts.transcript) : undefined,
  );
  const block = renderHandoff(opts.role, name, state, now.toISOString());
  // Refused before anything is written.
  const section = opts.resume === undefined ? undefined : resumeSection(opts.resume);
  const carried = existsSync(file) ? file : newestPlannerHandoff(file, opts);
  const existing = carried ? readFileSync(carried, 'utf-8') : undefined;
  let content = splice(existing, block);
  if (section !== undefined) {
    content = replaceResume(content, section, opts.role === 'planner' && opts.archive !== false);
  }
  mkdirSync(path.dirname(file), { recursive: true });
  let archivedBlocks: number | undefined;
  let archiveFile: string | undefined;
  if (opts.role === 'planner' && opts.archive !== false) {
    const rolled = rollArchive(content);
    archivedBlocks = rolled.archived.length;
    archiveFile = path.join(
      path.dirname(file),
      `${path.basename(file).replace(/\.md$/, '')}_archive.md`,
    );
    if (rolled.archived.length) {
      content = rolled.kept;
      const prior = existsSync(archiveFile) ? readFileSync(archiveFile, 'utf-8').trimEnd() : '';
      const add = rolled.archived.join('\n\n');
      writeFileSync(archiveFile, (prior ? prior + '\n\n' : '') + add + '\n', 'utf-8');
    }
  }
  writeFileSync(file, content, 'utf-8');
  if (opts.role === 'planner' && !opts.file) pointMemoryIndexAt(file);
  return {
    file,
    stateHash: hashHandoffState(state),
    regenerated: false,
    content,
    state,
    ...(archivedBlocks === undefined ? {} : { archivedBlocks, archiveFile }),
  };
}

/**
 * Return the handoff content. A missing file, or one whose recorded state hash
 * differs from the live state, is regenerated first.
 */
export function readHandoff(opts: HandoffOptions): HandoffResult {
  const now = (opts.now ?? clock)();
  const file = handoffPath(opts, now);
  const state = collectHandoffState(
    opts.boardDir,
    () => now,
    ledgerPath(opts, now),
    opts.transcript ? renderTranscriptSection(opts.transcript) : undefined,
  );
  const live = hashHandoffState(state);
  if (existsSync(file)) {
    const content = readFileSync(file, 'utf-8');
    const recorded = HASH_RE.exec(content)?.[1];
    if (recorded === live) return { file, stateHash: live, regenerated: false, content, state };
  }
  const written = writeHandoff(opts);
  return { ...written, regenerated: true };
}

/** Default size of the prose tail {@link boundedHandoffView} keeps, in characters. */
export const HANDOFF_PROSE_TAIL_CHARS = 8000;

/**
 * The bounded view of a handoff file (AISDLC-889): the generated block first, then
 * the last `tail` characters (cut at a line boundary) of the prose outside the
 * markers, then the file path. Notes are appended at the end of the file, so the
 * newest prose is what survives the cut.
 */
export function boundedHandoffView(
  content: string,
  file: string,
  tail: number = HANDOFF_PROSE_TAIL_CHARS,
): string {
  const start = content.indexOf(HANDOFF_BEGIN);
  const end = content.indexOf(HANDOFF_END);
  let block = '';
  let prose = content;
  if (start !== -1 && end !== -1 && end >= start) {
    block = content.slice(start, end + HANDOFF_END.length);
    prose = content.slice(0, start) + content.slice(end + HANDOFF_END.length);
  }
  prose = prose.trim();
  if (prose.length > tail) {
    const cut = prose.slice(prose.length - tail);
    const nl = cut.indexOf('\n');
    prose = `[earlier notes omitted; use --full]\n${nl === -1 ? cut : cut.slice(nl + 1)}`.trimEnd();
  }
  return [block, prose, file].filter((p) => p).join('\n\n');
}

/**
 * The default `handoff read` output (AISDLC-1535): {@link boundedHandoffView} with the generated
 * block re-rendered in its trimmed form. The file itself is not touched.
 */
export function briefHandoffView(opts: HandoffOptions, result: HandoffResult): string {
  const now = (opts.now ?? clock)();
  const { content, file, state } = result;
  const pair = findHandoffMarkers(content).pairs[0];
  if (!pair) return boundedHandoffView(content, file);
  const generatedAt = /^Generated (\S+) by /m.exec(content.slice(pair.start, pair.end))?.[1];
  const block = renderHandoff(
    opts.role,
    opts.name ?? opts.role,
    state,
    generatedAt ?? now.toISOString(),
    now,
  ).trimEnd();
  return boundedHandoffView(content.slice(0, pair.start) + block + content.slice(pair.end), file);
}
