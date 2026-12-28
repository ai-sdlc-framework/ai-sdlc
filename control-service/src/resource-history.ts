/**
 * The series of `resources.read` (AISDLC-1736): the last hour from the sampler's memory and from
 * what the log held when the service started (AISDLC-1814), a longer span from the sample records
 * of the shared log. A series is cut into at most
 * {@link MAX_RESOURCE_POINTS} buckets of time, and a point keeps the highest value of its samples
 * (the lowest free disk), so a one-sample peak stays visible. The log is read in chunks and the
 * event loop runs between them.
 */

import { open } from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import {
  MAX_RESOURCE_POINTS,
  type CallResponse,
  type ResourceSpan,
} from '@ai-sdlc/control-contract';
import { resolveLogDir } from '@ai-sdlc/reference/log';
import { now as clockNow } from './clock.js';
import type { ResourceSample, TimedSample } from './sampler.js';

type Result = CallResponse<'resources.read'>;
type Point = Result['points'][number];
type Field = Exclude<keyof Point, 'ts'>;

const HOUR_MS = 3_600_000;
export const SPAN_MS: Record<ResourceSpan, number> = {
  '1h': HOUR_MS,
  '24h': 24 * HOUR_MS,
  '14d': 14 * 24 * HOUR_MS,
};
const CHUNK_BYTES = 256 * 1024;

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function values(s: ResourceSample): Partial<Record<Field, number | null | undefined>> {
  const { host } = s;
  // A record of the log is read as it is: any part may be absent or of another shape.
  const groups = [
    ...(Array.isArray(s.shared) ? s.shared : []),
    ...(Array.isArray(s.projects) ? s.projects.flatMap((p) => p?.[2] ?? []) : []),
  ].filter((row) => Array.isArray(row) && row[0] !== 'other');
  const sum = (i: 1 | 2 | 3) =>
    s.total ? Math.round(groups.reduce((n, row) => n + (row[i] || 0), 0) * 10) / 10 : undefined;
  const free = Array.isArray(s.projects) ? s.projects.map((p) => p?.[1]).filter(isNumber) : [];
  return {
    cpu: host?.cpu,
    load: host?.load?.[0],
    usedMb: isNumber(host?.availMb) ? host.memMb - host.availMb : undefined,
    swapMb: host?.swapMb,
    procs: host?.procs,
    launchPerSec: s.launch?.perSec,
    sdlcCpu: sum(1),
    sdlcRssMb: sum(2),
    sdlcProcs: sum(3),
    diskFreeGb: free.length > 0 ? Math.min(...free) : undefined,
  };
}

function bucketed(from: number, to: number) {
  const width = (to - from) / MAX_RESOURCE_POINTS;
  const points: Array<Point | undefined> = new Array(MAX_RESOURCE_POINTS);
  return {
    add(ts: string, sample: ResourceSample): void {
      const at = Date.parse(ts);
      if (!(at >= from && at <= to)) return;
      const i = Math.min(MAX_RESOURCE_POINTS - 1, Math.floor((at - from) / width));
      const point = (points[i] ??= { ts });
      if (ts < point.ts) point.ts = ts;
      for (const [key, value] of Object.entries(values(sample)) as [Field, unknown][]) {
        if (!isNumber(value)) continue;
        const kept = point[key];
        point[key] =
          kept === undefined
            ? value
            : key === 'diskFreeGb'
              ? Math.min(kept, value)
              : Math.max(kept, value);
      }
    },
    points: (): Point[] => points.filter((p) => p !== undefined),
  };
}

/** Calls `line` for each line of a file that may not exist. */
async function eachLine(file: string, line: (text: string) => void): Promise<void> {
  const handle = await open(file, 'r').catch(() => undefined);
  if (!handle) return;
  try {
    const chunk = Buffer.alloc(CHUNK_BYTES);
    const decoder = new StringDecoder('utf8');
    let rest = '';
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, CHUNK_BYTES, null);
      if (bytesRead === 0) break;
      const lines = (rest + decoder.write(chunk.subarray(0, bytesRead))).split('\n');
      rest = lines.pop()!;
      for (const text of lines) line(text);
    }
    line(rest);
  } finally {
    await handle.close();
  }
}

/** Adds the sample records of the log between two times; returns the time of the newest. */
async function readLog(
  dir: string,
  from: number,
  to: number,
  add: (ts: string, sample: ResourceSample) => void,
): Promise<string> {
  let last = '';
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  for (let at = Date.parse(day(from)); at <= to; at += 24 * HOUR_MS) {
    await eachLine(path.join(dir, `control-service-${day(at)}.jsonl`), (text) => {
      if (!text.includes('"msg":"resource sample"')) return;
      let record: { ts?: unknown; attrs?: { sample?: ResourceSample } };
      try {
        record = JSON.parse(text) as typeof record;
      } catch {
        return; // a line cut by a crash
      }
      const sample = record.attrs?.sample;
      if (typeof record.ts !== 'string' || !sample) return;
      add(record.ts, sample);
      if (record.ts > last) last = record.ts;
    });
  }
  return last;
}

/**
 * The logged samples of the last hour. Read once at the start of the service, so the 1 hour series
 * survives a restart. A log that cannot be read gives no samples.
 */
export async function readRecentSamples(
  opts: { now?: Date; dir?: string | null } = {},
): Promise<TimedSample[]> {
  const to = (opts.now ?? clockNow()).getTime();
  const from = to - SPAN_MS['1h'];
  const dir = opts.dir === undefined ? resolveLogDir() : opts.dir;
  const found: TimedSample[] = [];
  if (!dir) return found;
  try {
    await readLog(dir, from, to, (ts, sample) => {
      if (Date.parse(ts) >= from) found.push({ ts, sample });
    });
  } catch {
    // The chart starts with what could be read; the service does not depend on it.
  }
  return found;
}

export async function readResources(
  span: ResourceSpan,
  memory: readonly TimedSample[],
  opts: { now?: Date; dir?: string | null; earlier?: readonly TimedSample[] } = {},
): Promise<Result> {
  const to = (opts.now ?? clockNow()).getTime();
  const from = to - SPAN_MS[span];
  const series = bucketed(from, to);
  const dir = opts.dir === undefined ? resolveLogDir() : opts.dir;
  const logged = span === '1h' || !dir ? '' : await readLog(dir, from, to, series.add);
  // From before this process started; a longer span reads them from the log itself.
  if (span === '1h') for (const { ts, sample } of opts.earlier ?? []) series.add(ts, sample);
  // What the log does not hold yet, or does not hold at all when logging is off.
  for (const { ts, sample } of memory) if (ts > logged) series.add(ts, sample);
  const newest = memory.at(-1);
  return {
    newest: newest ? { ts: newest.ts, sample: { ...newest.sample } } : null,
    span,
    points: series.points(),
  };
}
