/**
 * What the board knows happened while a PR was open (AISDLC-1750): the cause a `late-pr` alarm
 * records, computed instead of asked of a session. Sources: main red (`main-health.json`), board
 * holds (`hold-events.jsonl`), an executor limit of 0 (`executor-limit.json`), a machine restart
 * (boot time after the PR opened) and the task's failed or escalated verdict. Nothing here writes.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { HOLD_LOG_FILENAME, readHold } from '../hierarchy/hold.js';
import { readIntervals } from '../hierarchy/interval-log.js';

export const MAIN_HEALTH_FILENAME = 'main-health.json';
export const EXECUTOR_LIMIT_FILENAME = 'executor-limit.json';

export const BOARD_EVENT_KINDS = [
  'main-red',
  'board-hold',
  'executor-limit-0',
  'restart',
  'task-verdict',
] as const;
export type BoardEventKind = (typeof BOARD_EVENT_KINDS)[number];

export interface BoardEvent {
  kind: BoardEventKind;
  from: string;
  /** Absent while the event is still going on. */
  to?: string;
  detail?: string;
}

export const SECTION_HEADER = 'Board events while the PR was open:';
const DRAFT_NOTE = '- the PR is a draft, so it is credited no blocked state';

const describe = (e: BoardEvent): string => {
  const when =
    e.to === e.from ? `at ${e.from}` : `from ${e.from} ${e.to ? `to ${e.to}` : '(still going on)'}`;
  return `- ${e.kind} ${when}${e.detail ? `: ${e.detail}` : ''}`;
};

export function formatEventsSection(events: readonly BoardEvent[], draft: boolean): string {
  const lines = events.map(describe);
  if (draft) lines.push(DRAFT_NOTE);
  return [SECTION_HEADER, ...(lines.length ? lines : ['- none listed'])].join('\n');
}

/** The body with its events section replaced, or appended when it has none. */
export function replaceEventsSection(body: string, section: string): string {
  const lines = body.split('\n');
  const start = lines.indexOf(SECTION_HEADER);
  if (start < 0) return `${body}\n${section}`;
  let end = start + 1;
  while (end < lines.length && lines[end].startsWith('- ')) end += 1;
  return [...lines.slice(0, start), section, ...lines.slice(end)].join('\n');
}

/** `ai-sdlc/aisdlc-12.1-x` names AISDLC-12.1. */
export const taskIdOfBranch = (branch: string): string | undefined =>
  /^ai-sdlc\/(aisdlc-\d+(?:\.\d+)*)(?:-|$)/i.exec(branch)?.[1]?.toUpperCase();

function readLines(file: string): Record<string, unknown>[] {
  try {
    return readFileSync(file, 'utf-8')
      .split('\n')
      .flatMap((l) => {
        try {
          return l.trim() ? [JSON.parse(l) as Record<string, unknown>] : [];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

function holdEvents(boardDir: string): BoardEvent[] {
  const out: BoardEvent[] = [];
  let open: BoardEvent | undefined;
  for (const e of readLines(path.join(boardDir, HOLD_LOG_FILENAME))) {
    if (e.event === 'hold' && typeof e.since === 'string') {
      // A hold that replaces another keeps the first start.
      open ??= { kind: 'board-hold', from: e.since, detail: String(e.reason ?? '') };
    } else if (e.event === 'resume' && typeof e.at === 'string' && open) {
      out.push({ ...open, to: e.at });
      open = undefined;
    }
  }
  if (!open) {
    const held = readHold(boardDir);
    if (held?.since) open = { kind: 'board-hold', from: held.since, detail: held.reason };
  }
  return open ? [...out, open] : out;
}

function verdictEvents(boardDir: string, taskId: string): BoardEvent[] {
  const out: BoardEvent[] = [];
  const at = (when: string, detail: string): void => {
    out.push({ kind: 'task-verdict', from: when, to: when, detail });
  };
  for (const dir of ['done', 'failed']) {
    try {
      const v = JSON.parse(
        readFileSync(path.join(boardDir, dir, `${taskId}.verdict.json`), 'utf-8'),
      ) as { outcome?: string; completedAt?: string };
      if (v.outcome && v.outcome !== 'success' && v.completedAt) {
        at(v.completedAt, `${taskId} verdict ${v.outcome}`);
      }
    } catch {
      /* no verdict there */
    }
  }
  try {
    const name = new RegExp(`^${taskId.replace(/\./g, '\\.')}-(\\d{10,})\\.json$`);
    for (const file of readdirSync(path.join(boardDir, 'escalations'))) {
      const ms = name.exec(file)?.[1];
      if (ms) at(new Date(Number(ms)).toISOString(), `${taskId} escalated`);
    }
  } catch {
    /* no escalations */
  }
  return out;
}

export interface BoardEventsInput {
  boardDir: string;
  /** Head branch of the PR, which names its task. */
  branch: string;
  openedAt: string;
  /** Merge time, or now while the PR is open. */
  until: Date;
  bootTime: Date;
}

/** The events that overlap the life of the PR, oldest first. */
export function boardEventsFor(input: BoardEventsInput): BoardEvent[] {
  const { boardDir } = input;
  const opened = Date.parse(input.openedAt);
  const end = input.until.getTime();
  const intervals = (file: string, kind: BoardEventKind): BoardEvent[] =>
    readIntervals(boardDir, file).map((i) => ({
      kind,
      from: i.from,
      ...(i.to ? { to: i.to } : {}),
      ...(i.reason ? { detail: i.reason } : {}),
    }));
  const boot = input.bootTime.toISOString();
  const taskId = taskIdOfBranch(input.branch);
  const all: BoardEvent[] = [
    ...intervals(MAIN_HEALTH_FILENAME, 'main-red'),
    ...holdEvents(boardDir),
    ...intervals(EXECUTOR_LIMIT_FILENAME, 'executor-limit-0'),
    ...(input.bootTime.getTime() > opened
      ? [{ kind: 'restart' as const, from: boot, to: boot, detail: 'the machine booted' }]
      : []),
    ...(taskId ? verdictEvents(boardDir, taskId) : []),
  ];
  return all
    .filter((e) => Date.parse(e.from) <= end && (!e.to || Date.parse(e.to) >= opened))
    .sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
}

/**
 * Whether an open late PR still needs a session: nothing is listed, or one target period has passed
 * since the last listed event ended.
 */
export function isUnexplained(
  events: readonly BoardEvent[],
  now: Date,
  targetHours: number,
): boolean {
  if (events.length === 0) return true;
  if (events.some((e) => e.to === undefined)) return false;
  const lastEnd = Math.max(...events.map((e) => Date.parse(e.to!)));
  return now.getTime() - lastEnd >= targetHours * 3_600_000;
}
