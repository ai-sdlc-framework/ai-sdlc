/**
 * The one work-item id parser (RFC-0065 OQ-1, AISDLC-1877).
 *
 * A work item is `{source, key}`. A tracker item is written `source:key` (`gh:123`,
 * `jira:PROJ-123`, `linear:ENG-12`); its board id is `SOURCE-KEY` (`GH-123`,
 * `JIRA-PROJ-123`, `LINEAR-ENG-12`), lower-cased in branch and worktree names. A bare
 * `PROJ-123` is a backlog task, and `GH`, `JIRA`, `LINEAR` are reserved prefixes.
 *
 * Every task-id pattern is composed from the sources below; `scripts/check-work-item-id-patterns.mjs`
 * fails on one written elsewhere. `ai-sdlc-plugin/hooks/hierarchy/work-item-id.ts` mirrors
 * {@link WORK_ITEM_ID_SOURCE} (the hooks module cannot import this package).
 *
 * @module dispatch/work-item-id
 */

/** `PREFIX-N`, no sub-id. */
export const BACKLOG_ROOT_ID_SOURCE = String.raw`[A-Z][A-Z0-9]*-\d+`;
/** `PREFIX-N`, `PREFIX-N.M`, ... */
export const BACKLOG_ID_SOURCE = String.raw`${BACKLOG_ROOT_ID_SOURCE}(?:\.\d+)*`;
/** Tracker board ids the backlog shape does not cover (`GH-N` already has it). */
const TRACKER_ID_SOURCE = String.raw`(?:JIRA|LINEAR)-${BACKLOG_ROOT_ID_SOURCE}`;

/** Any board id in running text, without sub-ids on backlog ids. */
export const WORK_ITEM_ROOT_ID_SOURCE = `(?:${TRACKER_ID_SOURCE}|${BACKLOG_ROOT_ID_SOURCE})`;
/** Any board id in running text. Upper-case; add the `i` flag to accept any case. */
export const WORK_ITEM_ID_SOURCE = `(?:${TRACKER_ID_SOURCE}|${BACKLOG_ID_SOURCE})`;
/** {@link WORK_ITEM_ID_SOURCE} for case-sensitive matching of lower-case branch names. */
export const WORK_ITEM_SLUG_SOURCE = WORK_ITEM_ID_SOURCE.replace(/A-Z/g, 'a-z').replace(
  /JIRA\|LINEAR/,
  'jira|linear',
);
/** Shape of an id the board accepts when building paths (multi-part prefixes allowed). */
export const BOARD_ID_SOURCE = String.raw`[A-Z][A-Z0-9-]*-[0-9]+(?:\.[0-9]+)*`;

export type TrackerSource = 'github' | 'jira' | 'linear';
export type WorkItemSource = 'backlog' | TrackerSource;

export interface WorkItemRef {
  source: WorkItemSource;
  /** The source's own id: `AISDLC-12`, `123`, `PROJ-123`, `ENG-12`. */
  key: string;
}

export type WorkItemParse = { ok: true; ref: WorkItemRef } | { ok: false; reason: string };

const TRACKERS: Record<TrackerSource, { written: string; prefix: string; key: RegExp }> = {
  github: { written: 'gh', prefix: 'GH', key: /^[1-9]\d*$/ },
  jira: { written: 'jira', prefix: 'JIRA', key: new RegExp(`^${BACKLOG_ROOT_ID_SOURCE}$`) },
  linear: { written: 'linear', prefix: 'LINEAR', key: new RegExp(`^${BACKLOG_ROOT_ID_SOURCE}$`) },
};

const TRACKER_SOURCES = Object.keys(TRACKERS) as TrackerSource[];

export const RESERVED_PREFIXES: readonly string[] = TRACKER_SOURCES.map((s) => TRACKERS[s].prefix);

const RESERVED_ID = new RegExp(`^(?:${RESERVED_PREFIXES.join('|')})-`, 'i');
const BACKLOG_KEY = new RegExp(`^${BACKLOG_ID_SOURCE}$`, 'i');
const BOARD_ID = new RegExp(`^${BOARD_ID_SOURCE}$`);

/** Throw when a repository's backlog prefix is one of the reserved tracker prefixes. */
export function assertBacklogPrefix(prefix: string | null | undefined): void {
  const upper = prefix?.toUpperCase();
  if (upper && RESERVED_PREFIXES.includes(upper)) {
    throw new Error(
      `backlog task_prefix '${prefix}' is reserved for tracker work items (${RESERVED_PREFIXES.join(', ')})`,
    );
  }
}

function refuse(reason: string): WorkItemParse {
  return { ok: false, reason };
}

function trackerRef(source: TrackerSource, key: string): WorkItemParse {
  if (!TRACKERS[source].key.test(key)) {
    return refuse(
      `'${key}' is not a ${source} key the board id can carry` +
        (key.includes('_') ? ' (underscore)' : ''),
    );
  }
  return { ok: true, ref: { source, key } };
}

/** Parse the written form: `source:key`, or a bare backlog task id. Nothing is altered. */
export function parseWorkItemRef(written: string): WorkItemParse {
  const colon = written.indexOf(':');
  if (colon >= 0) {
    const name = written.slice(0, colon);
    const source = TRACKER_SOURCES.find((s) => TRACKERS[s].written === name);
    if (!source) return refuse(`unknown work-item source '${name}'`);
    return trackerRef(source, written.slice(colon + 1));
  }
  if (RESERVED_ID.test(written)) {
    return refuse(
      `'${written}' uses a reserved prefix (${RESERVED_PREFIXES.join(', ')}); write a tracker item as source:key`,
    );
  }
  if (!BACKLOG_KEY.test(written)) return refuse(`'${written}' is not a work-item reference`);
  return { ok: true, ref: { source: 'backlog', key: written } };
}

/** The written form of a reference. */
export function formatWorkItemRef(ref: WorkItemRef): string {
  return ref.source === 'backlog' ? ref.key : `${TRACKERS[ref.source].written}:${ref.key}`;
}

/** The board id of a reference. Throws on a key the id cannot carry. */
export function toBoardId(ref: WorkItemRef): string {
  const parsed =
    ref.source === 'backlog' ? parseWorkItemRef(ref.key) : trackerRef(ref.source, ref.key);
  if (!parsed.ok) throw new Error(parsed.reason);
  return ref.source === 'backlog'
    ? ref.key.toUpperCase()
    : `${TRACKERS[ref.source].prefix}-${ref.key}`;
}

/** The reference a board id stands for. */
export function fromBoardId(id: string): WorkItemParse {
  if (!BOARD_ID.test(id)) return refuse(`'${id}' is not a board id`);
  for (const source of TRACKER_SOURCES) {
    const head = `${TRACKERS[source].prefix}-`;
    if (id.startsWith(head)) return trackerRef(source, id.slice(head.length));
  }
  return { ok: true, ref: { source: 'backlog', key: id } };
}

/** The lower-cased board id used in branch and worktree names. */
export function workItemSlug(ref: WorkItemRef): string {
  return toBoardId(ref).toLowerCase();
}
