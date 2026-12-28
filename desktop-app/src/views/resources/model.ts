/**
 * What the Resources view shows, computed from the answers of `resources.read` and
 * `resources.limits` (AISDLC-1737). No React here.
 */
import type { CallResponse, ResourceSpan } from '@ai-sdlc/control-contract';

export type ResourceRead = CallResponse<'resources.read'>;
export type ResourcePoint = ResourceRead['points'][number];
export type LimitRow = CallResponse<'resources.limits'>['rows'][number];

/** A sample older than this is not shown as live. */
export const STALE_AFTER_MS = 30_000;
/** How often the sampler of the service takes a sample. */
export const SAMPLE_EVERY_MS = 10_000;

// ── The newest sample ────────────────────────────────────────────────────────

/** `[label, CPU % of the host, resident MB, processes]`. */
export type GroupRow = [string, number, number, number];

export interface Sample {
  host: {
    load: number[];
    cores: number | null;
    cpu: number | null;
    memMb: number | null;
    availMb: number | null;
    swapMb: number | null;
    procs: number | null;
  };
  launchPerSec: number | null;
  /** `[CPU %, resident MB, processes]` of every process listed. */
  total: [number, number, number] | null;
  projects: { label: string; freeGb: number | null; rows: GroupRow[] }[];
  shared: GroupRow[];
  error: string | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const groupRows = (v: unknown): GroupRow[] =>
  list(v)
    .filter((r): r is unknown[] => Array.isArray(r) && typeof r[0] === 'string')
    .map((r) => [r[0] as string, num(r[1]) ?? 0, num(r[2]) ?? 0, num(r[3]) ?? 0]);

/** The sample is loose in the contract: a part the service did not measure is null. */
export function parseSample(raw: Record<string, unknown>): Sample {
  const host = obj(raw.host);
  const total = list(raw.total);
  return {
    host: {
      load: list(host.load).map((n) => num(n) ?? 0),
      cores: num(host.cores),
      cpu: num(host.cpu),
      memMb: num(host.memMb),
      availMb: num(host.availMb),
      swapMb: num(host.swapMb),
      procs: num(host.procs),
    },
    launchPerSec: num(obj(raw.launch).perSec),
    total: total.length === 3 ? [num(total[0]) ?? 0, num(total[1]) ?? 0, num(total[2]) ?? 0] : null,
    projects: list(raw.projects)
      .filter((p): p is unknown[] => Array.isArray(p) && typeof p[0] === 'string')
      .map((p) => ({ label: p[0] as string, freeGb: num(p[1]), rows: groupRows(p[2]) })),
    shared: groupRows(raw.shared),
    error: typeof raw.error === 'string' ? raw.error : null,
  };
}

// ── Formats ──────────────────────────────────────────────────────────────────

export const fmt = (n: number): string => String(Number(n.toFixed(1)));
export const fmtMb = (mb: number): string =>
  mb >= 1024 ? `${fmt(mb / 1024)} GB` : `${Math.round(mb)} MB`;
export const fmtBytes = (b: number): string =>
  b >= 1024 ** 3 ? `${fmt(b / 1024 ** 3)} GB` : `${fmt(b / 1024 ** 2)} MB`;

export function fmtAge(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 120) return `${s} seconds`;
  const m = Math.round(s / 60);
  if (m < 120) return `${m} minutes`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} hours` : `${Math.round(h / 24)} days`;
}

function fmtMs(ms: number): string {
  if (ms >= 60_000) return `${fmt(ms / 60_000)} min`;
  return `${fmt(ms / 1000)} s`;
}

/** A value of a limit row in its unit. */
export function fmtValue(v: number | boolean | null, unit: string): string {
  if (v === null) return 'none';
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (unit === 'bytes') return fmtBytes(v);
  if (unit === 'ms') return fmtMs(v);
  // The row's name already says what a count or a load is of.
  if (unit === '' || unit === 'on/off' || unit === 'count' || unit === 'load') return fmt(v);
  return `${fmt(v)} ${v === 1 ? unit.replace(/^(executor|run|day|worker)s\b/, '$1') : unit}`;
}

export const fmtCurrent = (row: LimitRow): string =>
  row.measured && row.current !== null ? fmtValue(row.current, row.unit) : 'not measured';

// ── What holds work ──────────────────────────────────────────────────────────

export interface ProjectLimits {
  project: string;
  /** The project's folder, so a file under it is shown without it. */
  root: string;
  /** Null when the limits or the board could not be read. */
  rows: LimitRow[] | null;
  queued: number | null;
}

const find = (rows: LimitRow[], name: string): LimitRow | undefined =>
  rows.find((r) => r.name === name);
const numberOf = (row: LimitRow | undefined): number | null =>
  typeof row?.value === 'number' ? row.value : null;

const runs = (n: number): string => (n === 1 ? '1 executor runs' : `${n} executors run`);

/**
 * Why the budget pacer holds new claims, one clause per window that is over its line. A window
 * under `resume --budget` holds nothing; the service says so in the row's detail.
 */
function paceReasons(rows: LimitRow[]): string[] {
  return (
    [
      ['budget pacer 7d', '7 day'],
      ['budget pacer 5h', '5 hour'],
    ] as const
  ).flatMap(([name, window]) => {
    const row = find(rows, name);
    const limit = numberOf(row);
    if (limit === null || row?.current == null || row.current <= limit) return [];
    if (row.detail?.includes('override active')) return [];
    return [
      `the ${window} usage is ${fmt(row.current)} points above the budget line and the limit is ${fmt(limit)}`,
    ];
  });
}

/** Why no new executor can start, from the row that set the executor cap. */
function capReason(rows: LimitRow[]): string | null {
  const cap = find(rows, 'executor cap');
  const limit = numberOf(cap);
  if (limit === null) return null;
  const live = cap!.current ?? 0;
  if (limit > 0 && live < limit) return null;
  switch (cap!.limitedBy) {
    case 'load headroom': {
      const memory = find(rows, 'available memory floor');
      const floor = numberOf(memory);
      if (floor !== null && memory?.current != null && memory.current < floor) {
        return `available memory is ${fmtBytes(memory.current)} and the floor is ${fmtBytes(floor)}`;
      }
      const idle = find(rows, 'idle CPU');
      const needed = numberOf(idle);
      if (needed === null) return 'the machine leaves no room';
      return idle?.current != null
        ? `idle CPU is ${fmt(idle.current)}% and ${fmt(needed)}% is needed`
        : 'idle CPU is not measured over 5 minutes yet';
    }
    case 'pacer allowance':
      // With nothing allowed, the pace clause says why.
      return limit === 0 ? null : `${runs(live)} and the budget pacer allows ${limit}`;
    case 'board ceiling':
      return `${runs(live)} and the board ceiling is ${limit}`;
    default:
      return `${runs(live)} and the limit is ${limit}`;
  }
}

/**
 * One sentence for each limit that holds work. A project with an empty queue is named only when a
 * new task could not start at all. Projects held for the same reason share a sentence.
 */
export function holdSentences(projects: readonly ProjectLimits[]): string[] {
  const held = new Map<string, string[]>();
  const add = (sentence: string, project: string) =>
    held.set(sentence, [...(held.get(sentence) ?? []), project]);
  const unread: string[] = [];
  for (const { project, rows, queued } of projects) {
    if (!rows || queued === null) {
      unread.push(project);
      continue;
    }
    const paces = paceReasons(rows);
    const stopped = numberOf(find(rows, 'executor cap')) === 0 || paces.length > 0;
    if (queued > 0 || stopped) {
      const lead = queued > 0 ? 'New tasks are waiting' : 'A new task would wait';
      const cap = capReason(rows);
      for (const reason of [...(cap ? [cap] : []), ...paces]) add(`${lead}: ${reason}`, project);
    }
    const quota = find(rows, 'github quota floor');
    const floor = numberOf(quota);
    if (floor !== null && quota?.current != null && quota.current < floor) {
      add(
        `GitHub reads are paused: ${fmt(quota.current)} requests remain and the floor is ${fmt(floor)}`,
        project,
      );
    }
  }
  const out = [...held].map(([sentence, names]) =>
    names.length === projects.length ? sentence : `${sentence} (${names.join(', ')})`,
  );
  if (unread.length > 0) {
    out.push(`It is not known whether work is held in ${unread.join(', ')}: no limits were read.`);
  }
  return out;
}

// ── Who is using it ──────────────────────────────────────────────────────────

export interface UsageRow {
  key: string;
  name: string;
  cpu: number;
  rssMb: number;
  procs: number;
  children: UsageRow[];
}

export type SortColumn = 'name' | 'cpu' | 'rssMb' | 'procs';
export interface Sort {
  column: SortColumn;
  ascending: boolean;
}

const JOBS: Record<string, string> = {
  planner: 'Planner session',
  dispatch: 'Dispatch session',
  scheduler: 'Scheduler (background job)',
  watchdog: 'Watchdog (background job)',
  webhook: 'Webhook (background job)',
  service: 'Control service',
  desktop: 'Desktop app',
};

export function groupName(label: string): string {
  if (label.startsWith('executor:')) {
    const what = label.slice('executor:'.length);
    return /^\d+$/.test(what) ? `Executor session ${what}` : `Task ${what}`;
  }
  return JOBS[label] ?? label;
}

const usage = (key: string, name: string, [, cpu, rssMb, procs]: GroupRow): UsageRow => ({
  key,
  name,
  cpu,
  rssMb,
  procs,
  children: [],
});

const tenth = (n: number): number => Math.round(n * 10) / 10;

/**
 * A row for each project with its groups under it, one for each group no project owns, and always
 * one for everything else, so the rows add up to every process listed.
 */
export function usageRows(sample: Sample, otherName: string): UsageRow[] {
  const projects = sample.projects.map((p, i): UsageRow => {
    const children = p.rows.map((r) => usage(`${i}/${r[0]}`, groupName(r[0]), r));
    const sum = (pick: (r: UsageRow) => number) => children.reduce((n, r) => n + pick(r), 0);
    return {
      key: `p${i}`,
      name: p.label,
      cpu: tenth(sum((r) => r.cpu)),
      rssMb: sum((r) => r.rssMb),
      procs: sum((r) => r.procs),
      children,
    };
  });
  const shared = sample.shared
    .filter((r) => r[0] !== 'other')
    .map((r) => usage(`s/${r[0]}`, groupName(r[0]), r));
  const other = sample.shared.find((r) => r[0] === 'other') ?? ['other', 0, 0, 0];
  return [...projects, ...shared, usage('s/other', otherName, other as GroupRow)];
}

export function sortRows(rows: readonly UsageRow[], { column, ascending }: Sort): UsageRow[] {
  const sign = ascending ? 1 : -1;
  return [...rows]
    .sort((a, b) =>
      column === 'name' ? sign * a.name.localeCompare(b.name) : sign * (a[column] - b[column]),
    )
    .map((r) => ({ ...r, children: sortRows(r.children, { column, ascending }) }));
}

// ── History ──────────────────────────────────────────────────────────────────

export const SPAN_MS: Record<ResourceSpan, number> = {
  '1h': 3_600_000,
  '24h': 86_400_000,
  '14d': 14 * 86_400_000,
};
export const SPAN_NAMES: Record<ResourceSpan, string> = {
  '1h': '1 hour',
  '24h': '24 hours',
  '14d': '14 days',
};
/** The service cuts a span into at most this many buckets. */
const BUCKETS = 500;
/** The axis never covers less, so a first sample does not fill the chart. */
const MIN_AXIS_MS = 60_000;

export type PointField = Exclude<keyof ResourcePoint, 'ts'>;

export interface Series {
  /** The start of the time axis: the start of the span, or the first sample when that is later. */
  from: number;
  /** The runs of values with no missing sample between them: `[time, value]`. */
  segments: [number, number][][];
  /** The times with no sample: `[from, to]`. */
  gaps: [number, number][];
  values: number[];
}

/** Cuts the points of one field where samples are missing. */
export function series(
  points: readonly ResourcePoint[],
  field: PointField,
  span: ResourceSpan,
  to: number,
): Series {
  const start = to - SPAN_MS[span];
  // Of all fields, so the charts share one axis.
  const first = points.reduce((min, p) => {
    const t = Date.parse(p.ts);
    return t >= start && t < min ? t : min;
  }, Infinity);
  const from = first === Infinity ? start : Math.max(start, Math.min(first, to - MIN_AXIS_MS));
  // Two and a half of the expected steps: one late sample is not a gap.
  const longest = 2.5 * Math.max(SAMPLE_EVERY_MS, SPAN_MS[span] / BUCKETS);
  const at = points
    .flatMap((p): [number, number][] => {
      const t = Date.parse(p.ts);
      const v = p[field];
      return v === undefined || !(t >= start) ? [] : [[Math.min(t, to), v]];
    })
    .sort((a, b) => a[0] - b[0]);
  const segments: [number, number][][] = [];
  const gaps: [number, number][] = [];
  let last = from;
  for (const point of at) {
    const broken = point[0] - last > longest;
    if (broken) gaps.push([last, point[0]]);
    if (broken || segments.length === 0) segments.push([]);
    segments.at(-1)!.push(point);
    last = point[0];
  }
  if (to - last > longest) gaps.push([last, to]);
  return { from, segments, gaps, values: at.map((p) => p[1]) };
}
