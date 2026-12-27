/**
 * The transcripts of this machine (AISDLC-1815): how long Claude Code keeps them
 * (`cleanupPeriodDays` of `~/.claude/settings.json`, the one value), the size limit the app stores,
 * and what `~/.claude/projects` holds. Nothing here deletes a transcript; the limit only raises a
 * warning. The write of the two settings is in `transcripts-write.ts`.
 *
 * The folder is measured at most once an hour and the figures are kept in a file; every reader uses
 * that file.
 *
 * @module hierarchy/transcripts
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { now as clockNow } from '../clock.js';

export const TRANSCRIPT_DAYS_DEFAULT = 30;
export const TRANSCRIPT_DAYS_MIN = 7;
export const TRANSCRIPT_DAYS_MAX = 365;
/** A GB here is 1024^3 bytes, as in the disk report. */
export const TRANSCRIPT_GB = 1024 ** 3;
export const TRANSCRIPT_LIMIT_DEFAULT_GB = 60;
export const TRANSCRIPT_LIMIT_MAX_GB = 100_000;
export const TRANSCRIPT_MEASURE_INTERVAL_MS = 60 * 60 * 1000;
export const TRANSCRIPT_WARN_PERCENT = 80;
/** The span growth per day is taken over. */
const GROWTH_DAYS = 7;
const DAY_MS = 86_400_000;

export const claudeSettingsFile = (home: string): string => join(home, '.claude', 'settings.json');
export const transcriptsDir = (home: string): string => join(home, '.claude', 'projects');
export const transcriptStateDir = (home: string): string => join(home, '.ai-sdlc', 'transcripts');
export const transcriptLimitFile = (home: string): string =>
  join(transcriptStateDir(home), 'limit.json');
export const transcriptSizeFile = (home: string): string =>
  join(transcriptStateDir(home), 'size.json');

export interface TranscriptSize {
  measuredAt: string;
  /** Allocated bytes of the whole folder. */
  bytes: number;
  /** Files Claude Code can delete: every file outside a project's `memory` folder. */
  files: number;
  /** The last change of the oldest transcript (`.jsonl`). */
  oldestAt?: string;
  /** Mean bytes written per day over the last {@link GROWTH_DAYS} days. */
  growthBytesPerDay: number;
  /** `[age in whole days, files, bytes]` of the files counted in `files`. */
  ages: Array<[number, number, number]>;
}

/** Walks the folder without blocking the process; symlinks are never followed. */
export async function measureTranscripts(
  home: string,
  now: Date = clockNow(),
): Promise<TranscriptSize> {
  const at = now.getTime();
  const ages = new Map<number, [number, number]>();
  let bytes = 0;
  let files = 0;
  let recent = 0;
  let oldest = Infinity;
  const root = transcriptsDir(home);
  const stack: Array<{ path: string; depth: number; memory: boolean }> = [
    { path: root, depth: 0, memory: false },
  ];
  while (stack.length > 0) {
    const { path, depth, memory } = stack.pop()!;
    let st;
    try {
      st = await lstat(path);
    } catch {
      continue; // deleted while we walked, or no transcripts at all
    }
    const size = (st.blocks ?? 0) * 512;
    bytes += size;
    if (st.isDirectory()) {
      let names: string[];
      try {
        names = await readdir(path);
      } catch (err) {
        // An unreadable root is no measurement; a folder inside it counts as empty.
        if (path === root) throw err;
        continue;
      }
      for (const n of names) {
        // `<project>/memory` holds notes that the cleanup leaves.
        stack.push({
          path: join(path, n),
          depth: depth + 1,
          memory: memory || (depth === 1 && n === 'memory'),
        });
      }
      continue;
    }
    if (memory || !st.isFile()) continue;
    const age = Math.max(0, Math.floor((at - st.mtimeMs) / DAY_MS));
    const bucket = ages.get(age) ?? [0, 0];
    ages.set(age, [bucket[0] + 1, bucket[1] + size]);
    files += 1;
    if (at - st.mtimeMs < GROWTH_DAYS * DAY_MS) recent += size;
    if (path.endsWith('.jsonl')) oldest = Math.min(oldest, st.mtimeMs);
  }
  // A folder younger than the span is averaged over its own age.
  const span = Number.isFinite(oldest)
    ? Math.min(GROWTH_DAYS, Math.max(1, (at - oldest) / DAY_MS))
    : GROWTH_DAYS;
  return {
    measuredAt: now.toISOString(),
    bytes,
    files,
    ...(Number.isFinite(oldest) ? { oldestAt: new Date(oldest).toISOString() } : {}),
    growthBytesPerDay: Math.round(recent / span),
    ages: [...ages].sort((a, b) => a[0] - b[0]).map(([age, [n, b]]) => [age, n, b]),
  };
}

/**
 * The stored figures. A machine with no transcript folder holds nothing, so it needs no file;
 * otherwise undefined until the first measurement.
 */
export function readTranscriptSize(home: string): TranscriptSize | undefined {
  if (!existsSync(transcriptsDir(home))) {
    const measuredAt = clockNow().toISOString();
    return { measuredAt, bytes: 0, files: 0, growthBytesPerDay: 0, ages: [] };
  }
  try {
    const s = JSON.parse(readFileSync(transcriptSizeFile(home), 'utf8')) as TranscriptSize;
    return typeof s.bytes === 'number' && Array.isArray(s.ages) ? s : undefined;
  } catch {
    return undefined;
  }
}

/** Measures and stores the figures when the stored ones are missing or an hour old. */
export async function refreshTranscriptSize(
  home: string,
  now: Date = clockNow(),
): Promise<boolean> {
  const at = Date.parse(readTranscriptSize(home)?.measuredAt ?? '');
  if (Number.isFinite(at) && now.getTime() - at < TRANSCRIPT_MEASURE_INTERVAL_MS) return false;
  const size = await measureTranscripts(home, now);
  mkdirSync(transcriptStateDir(home), { recursive: true, mode: 0o700 });
  const tmp = `${transcriptSizeFile(home)}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(size)}\n`, { mode: 0o600 });
  renameSync(tmp, transcriptSizeFile(home));
  return true;
}

export type ClaudeSettings =
  { ok: true; settings: Record<string, unknown> } | { ok: false; reason: string };

/** The Claude Code settings file; absent reads as empty, anything but a JSON object is refused. */
export function readClaudeSettings(home: string): ClaudeSettings {
  let text: string;
  try {
    text = readFileSync(claudeSettingsFile(home), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, settings: {} };
    return { ok: false, reason: 'The Claude Code settings file cannot be read.' };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return { ok: true, settings: parsed as Record<string, unknown> };
    }
  } catch {
    /* refused below */
  }
  return {
    ok: false,
    reason: 'The Claude Code settings file is not valid JSON; it was left as it is.',
  };
}

export function readTranscriptLimitGb(home: string): number {
  try {
    const v = (JSON.parse(readFileSync(transcriptLimitFile(home), 'utf8')) as { limitGb?: unknown })
      .limitGb;
    if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= TRANSCRIPT_LIMIT_MAX_GB) {
      return v;
    }
  } catch {
    /* not set */
  }
  return TRANSCRIPT_LIMIT_DEFAULT_GB;
}

export interface TranscriptStatus {
  /** `cleanupPeriodDays`; null when the settings file does not say it readably. */
  days: number | null;
  daysIsDefault: boolean;
  settingsError: string | null;
  limitGb: number;
  /** Null until the first measurement. */
  measuredAt: string | null;
  bytes: number | null;
  files: number | null;
  oldestAt: string | null;
  growthBytesPerDay: number | null;
  /** The size when the full period is reached: growth per day times the days kept. */
  expectedBytes: number | null;
}

export function readTranscriptStatus(home: string): TranscriptStatus {
  const read = readClaudeSettings(home);
  const raw = read.ok ? read.settings.cleanupPeriodDays : undefined;
  let days: number | null = null;
  let settingsError: string | null = read.ok ? null : read.reason;
  if (read.ok && raw === undefined) days = TRANSCRIPT_DAYS_DEFAULT;
  else if (typeof raw === 'number' && Number.isFinite(raw)) days = raw;
  else if (read.ok) settingsError = 'cleanupPeriodDays in the settings file is not a number.';
  const size = readTranscriptSize(home);
  return {
    days,
    daysIsDefault: read.ok && raw === undefined,
    settingsError,
    limitGb: readTranscriptLimitGb(home),
    measuredAt: size?.measuredAt ?? null,
    bytes: size?.bytes ?? null,
    files: size?.files ?? null,
    oldestAt: size?.oldestAt ?? null,
    growthBytesPerDay: size?.growthBytesPerDay ?? null,
    expectedBytes: size && days !== null ? Math.round(size.growthBytesPerDay * days) : null,
  };
}

/** What a lower number of days would let Claude Code delete, from the last measurement. */
export function transcriptsOlderThan(
  size: TranscriptSize,
  days: number,
): { files: number; bytes: number } {
  return size.ages
    .filter(([age]) => age >= days)
    .reduce((sum, [, n, b]) => ({ files: sum.files + n, bytes: sum.bytes + b }), {
      files: 0,
      bytes: 0,
    });
}
