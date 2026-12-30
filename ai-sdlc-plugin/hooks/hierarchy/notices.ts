// AISDLC-1682 (DEC-0523 `coalesce`): a session holds a limited number of undelivered peer messages and drops the
// rest, and an accepted message cannot be edited. So while the last notice to a recipient has no receipt, later
// notices are kept on the board (`handoff/notices.json`) and folded into one message before the next send.
// Commands (`enqueue`, `rotate`, `reenter`) are not notices and never come here.
// AISDLC-1969: only a notice that needs action sends a message. Information waits in the box and rides along.
import { ran, resolveBoardDir, safe, writeBoardFile } from './executor.ts';

type Any = any;

/** With no receipt for this long, the outstanding and held notices are sent again. */
export const NOTICE_RESEND_MS = 60 * 60_000;
export const NOTICES_FILE = 'handoff/notices.json';

/** The class of a notice, set in code by its sender. A notice with no class needs action. */
export const ACTION = true;
export const INFORMATION = false;

export interface NoticeItem {
  text: string;
  /** {@link INFORMATION} waits for a notice that needs action; absent counts as {@link ACTION}. */
  needsAction?: boolean;
  /** Ids of the message requests this line settles; each gets its `.delivered` marker once it is sent. */
  requestIds?: string[];
}

export interface NoticeBox {
  /** The last message the host accepted, until its receipt is seen. */
  inflight?: {
    at: string;
    /** `pid:startedAt` of the recipient at send time; a different one means the session was replaced. */
    incarnation: string;
    /** `at` of the receipt that existed at send time, which therefore does not answer this send. */
    prior: string;
    items: NoticeItem[];
  };
  pending: NoticeItem[];
}

interface Board {
  boxes: Record<string, NoticeBox>;
  receipts: Record<string, { at?: unknown; from?: unknown }>;
  incarnations: Record<string, string>;
  /** Message ids an open gap still refers to; null when the watchdog wrote no record. */
  live?: string[] | null;
}

export interface NoticePorts {
  runProcess: (a: { command: string; args: string[] }) => Promise<Any>;
  send: (a: { to: string; text: string }) => Promise<Any>;
}

export interface NoticeState {
  boardDir?: string;
  projectDir?: string;
  sessionName?: string;
  /** Ids of message requests already sent. */
  messageSent?: Record<string, true>;
  /** Serialises the read-change-write of the notices file between the tick and received messages. */
  noticeChain?: Promise<unknown>;
}

/** Records one send, so `cli-hierarchy status` can set it beside the receipt. `at`: before the send started. */
export type RecordSend = (to: string, text: string, ok: boolean, at: string) => Promise<void>;

/** `held` and `refused` items stay on the board for a later send. */
export type NoticeOutcome = 'sent' | 'held' | 'refused';

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Prints `{boxes, receipts, incarnations, live}` for the board in argv[1]: the notices file, the receipt of
 * every recipient named in it or in argv[2], the roster's `pid:startedAt` per session name, and the watchdog
 * message ids an open gap still refers to.
 */
export const NOTICE_READ_SCRIPT =
  "const fs=require('fs'),p=require('path');const b=process.argv[1];const j=f=>{try{return JSON.parse(fs.readFileSync(p.join(b,f),'utf8'))}catch(e){}};const boxes=j('handoff/notices.json')||{};const receipts={},incarnations={};for(const n of [...Object.keys(boxes),process.argv[2]]){if(!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n||''))continue;const r=j('handoff/receipt-'+n+'.json');if(r)receipts[n]=r}for(const s of (j('hierarchy.json')||{}).sessions||[])if(s&&s.name&&(s.status==='running'||!incarnations[s.name]))incarnations[s.name]=s.pid+':'+s.startedAt;const w=j('watchdog-notices.json');const live=w&&w.notices?Object.values(w.notices).map(n=>n.messageId):null;process.stdout.write(JSON.stringify({boxes,receipts,incarnations,live}))";

async function readBoard(
  p: NoticePorts,
  state: NoticeState,
  to: string,
): Promise<Board | undefined> {
  const board = await resolveBoardDir(p.runProcess, state.boardDir, state.projectDir);
  if (!board) return undefined;
  const r = await safe(() =>
    p.runProcess({ command: 'node', args: ['-e', NOTICE_READ_SCRIPT, board, to] }),
  );
  try {
    const v = JSON.parse(String(((r.value ?? {}) as Any).stdout ?? '')) as Board;
    return v?.boxes && v.receipts && v.incarnations ? v : undefined;
  } catch {
    return undefined;
  }
}

function writeBoxes(p: NoticePorts, state: NoticeState, boxes: Board['boxes']): Promise<boolean> {
  return writeBoardFile(p.runProcess, state, NOTICES_FILE, JSON.stringify(boxes));
}

function locked<T>(state: NoticeState, fn: () => Promise<T>): Promise<T> {
  const run = (state.noticeChain ?? Promise.resolve()).then(fn);
  state.noticeChain = run.catch(() => undefined);
  return run;
}

const WATCHDOG = /^\[watchdog-report [^\]]+\] row (\S+) .*?: item ([^,;]+), \d+s old/;

/** States of which only the newest line matters, by how the line starts. */
const STATE_KEYS: Array<[RegExp, string]> = [
  [/^blockers changed:/, 'blockers'],
  [/^Progress: /, 'progress'],
  [/^budget pacer: /, 'budget-pacer'],
  [/^hierarchy loop canary (?:started|passed) /, 'loop-canary'],
];

const needsAction = (item: NoticeItem): boolean => item.needsAction !== INFORMATION;

/** Two notices with the same key are the same fact or an older value of the same state. */
export function noticeKey(text: string, action: boolean = ACTION): string {
  // An unchanged watchdog repeat covers every open gap, so the newest one replaces the others.
  if (!action && text.startsWith('[watchdog-report ')) return 'watchdog-repeat';
  const w = WATCHDOG.exec(text);
  if (w) return `watchdog:${w[1]}/${w[2]}`;
  return STATE_KEYS.find(([shape]) => shape.test(text))?.[1] ?? text;
}

/**
 * AISDLC-1711: a kept watchdog report no open gap refers to (its gaps closed, or a newer report covers
 * them) is not sent. Every other line is kept.
 */
function isCurrent(item: NoticeItem, live: Board['live']): boolean {
  if (!live || !item.text.startsWith('[watchdog-report ')) return true;
  const id = /^\[watchdog-report ([0-9]+-[a-z0-9]+)\]/.exec(item.text)?.[1];
  return !id || live.includes(id);
}

/** Keep the newest line of each key, carrying over the request ids of the lines it replaces. */
export function foldNotices(items: NoticeItem[]): NoticeItem[] {
  const out = new Map<string, NoticeItem>();
  for (const item of items) {
    const key = noticeKey(item.text, needsAction(item));
    const old = out.get(key);
    const ids = [...new Set([...(old?.requestIds ?? []), ...(item.requestIds ?? [])])];
    const information = !needsAction(item) && !(old && needsAction(old));
    out.delete(key);
    out.set(key, {
      text: item.text,
      ...(information ? { needsAction: INFORMATION } : {}),
      ...(ids.length ? { requestIds: ids } : {}),
    });
  }
  return [...out.values()];
}

/**
 * One line: the notices that need action first, watchdog reports leading so the message still starts with
 * their marker, then the information under one label.
 */
export function foldedLine(items: NoticeItem[]): string {
  const rank = (i: NoticeItem) => (i.text.startsWith('[watchdog-report ') ? 0 : 1);
  const line = (list: NoticeItem[]) =>
    [...list]
      .sort((a, b) => rank(a) - rank(b))
      .map((i) => i.text.replace(/\s*[\r\n]+\s*/g, '; ').trim())
      .join(' | ');
  const action = items.filter(needsAction);
  const information = items.filter((i) => !needsAction(i));
  return [
    ...(action.length ? [line(action)] : []),
    ...(information.length ? [`information: ${line(information)}`] : []),
  ].join(' | ');
}

/** Send one message and, once the host accepts it, mark every message request in it delivered. */
async function sendNow(
  p: NoticePorts,
  state: NoticeState,
  record: RecordSend,
  to: string,
  text: string,
  items: NoticeItem[],
): Promise<boolean> {
  const at = new Date().toISOString();
  const ok = ran(await safe(() => p.send({ to, text })));
  await record(to, text, ok, at);
  if (!ok) return false;
  for (const id of items.flatMap((i) => i.requestIds ?? [])) {
    (state.messageSent ??= {})[id] = true;
    await writeBoardFile(p.runProcess, state, `message-requests/${id}.delivered`, '');
  }
  return true;
}

function answered(
  box: NoticeBox,
  receipt: Board['receipts'][string] | undefined,
  me: string,
): boolean {
  const inflight = box.inflight;
  if (!inflight || typeof receipt?.at !== 'string' || typeof receipt.from !== 'string')
    return false;
  if (receipt.at === inflight.prior || Date.parse(receipt.at) < Date.parse(inflight.at))
    return false;
  return receipt.from === me || receipt.from.endsWith(`-${me}`);
}

/**
 * Send what `to` is due: nothing while its last message is unreceipted and recent, or while no notice needs
 * action, else every outstanding and held notice as one message. `asIs` is the text to use when the box holds only that new notice.
 */
async function flushBox(
  p: NoticePorts,
  state: NoticeState,
  record: RecordSend,
  board: Board,
  to: string,
  asIs?: string,
): Promise<NoticeOutcome> {
  const box = board.boxes[to]!;
  const receipt = board.receipts[to];
  const incarnation = board.incarnations[to] ?? '';
  if (answered(box, receipt, state.sessionName ?? 'operator-dispatch')) delete box.inflight;
  const out = box.inflight;
  if (out) {
    const replaced = !!out.incarnation && !!incarnation && out.incarnation !== incarnation;
    if (!replaced && Date.now() - Date.parse(out.at) < NOTICE_RESEND_MS) return 'held';
  }
  const items = foldNotices([...(out?.items ?? []), ...box.pending]).filter((i) =>
    isCurrent(i, board.live),
  );
  if (items.length === 0) {
    delete board.boxes[to];
    return 'held';
  }
  // AISDLC-1969: information alone never sends, and is not sent again after 60 minutes.
  if (!items.some(needsAction)) {
    delete box.inflight;
    box.pending = items;
    return 'held';
  }
  const at = new Date().toISOString();
  const only = items.length === 1 && items[0]!.text === asIs;
  const ok = await sendNow(p, state, record, to, only ? asIs! : foldedLine(items), items);
  delete box.inflight;
  box.pending = ok ? [] : items;
  if (ok) {
    const prior = typeof receipt?.at === 'string' ? receipt.at : '';
    box.inflight = { at, incarnation, prior, items };
  }
  return ok ? 'sent' : 'refused';
}

/**
 * Hand `item` to `to`: sent at once when nothing is outstanding, else kept on the board. Without a readable
 * board it is sent at once, so a notice is never held where it could be lost.
 */
export async function postNotice(
  p: NoticePorts,
  state: NoticeState,
  record: RecordSend,
  to: string,
  item: NoticeItem,
): Promise<NoticeOutcome> {
  return locked(state, async () => {
    const board = SAFE_NAME.test(to) ? await readBoard(p, state, to) : undefined;
    if (!board) {
      return (await sendNow(p, state, record, to, item.text, [item])) ? 'sent' : 'refused';
    }
    const box = (board.boxes[to] ??= { pending: [] });
    const known = [...(box.inflight?.items ?? []), ...box.pending].flatMap(
      (i) => i.requestIds ?? [],
    );
    // A held request is reported by every tick until it is sent; it is kept once.
    if (!item.requestIds?.some((id) => known.includes(id))) {
      box.pending = foldNotices([...box.pending, item]);
    }
    // Written before the send, so a reload during it loses nothing.
    await writeBoxes(p, state, board.boxes);
    const before = JSON.stringify(board.boxes);
    const outcome = await flushBox(p, state, record, board, to, item.text);
    if (JSON.stringify(board.boxes) !== before) await writeBoxes(p, state, board.boxes);
    return outcome;
  });
}

/** Once per tick: send the kept notices of every recipient whose last message was receipted or is overdue. */
export async function flushNotices(
  p: NoticePorts,
  state: NoticeState,
  record: RecordSend,
): Promise<void> {
  await locked(state, async () => {
    const board = await readBoard(p, state, '');
    if (!board) return;
    const before = JSON.stringify(board.boxes);
    for (const to of Object.keys(board.boxes)) {
      if (SAFE_NAME.test(to)) await flushBox(p, state, record, board, to);
    }
    if (JSON.stringify(board.boxes) !== before) await writeBoxes(p, state, board.boxes);
  });
}

/** A blockers list that emptied: a kept, not yet sent list is out of date and is dropped. */
export async function dropHeldBlockers(p: NoticePorts, state: NoticeState): Promise<void> {
  await locked(state, async () => {
    const board = await readBoard(p, state, '');
    if (!board) return;
    let changed = false;
    for (const box of Object.values(board.boxes)) {
      const kept = box.pending.filter((i) => noticeKey(i.text, needsAction(i)) !== 'blockers');
      changed ||= kept.length !== box.pending.length;
      box.pending = kept;
    }
    if (changed) await writeBoxes(p, state, board.boxes);
  });
}
