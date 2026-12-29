/**
 * RFC-0030 — file persistence for the command-line pipeline (AISDLC-1858).
 *
 * Signals, quarantine state and reports live under
 * `.ai-sdlc/state/signals/`. The directory carries its own `.gitignore` so
 * signal text is never committed, even in a project `init` never touched.
 *
 * @module signal-ingestion/store
 */

import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { now } from '../clock.js';
import type { StoredSignalRecord } from './residency.js';
import { InMemoryQuarantineStore, type QuarantineEntry } from './significance.js';
import type { CustomerTier, RawSignal } from './types.js';

const LOCK_STALE_MS = 60_000;
const LOCK_WAIT_MS = 10_000;

export type PersistedSignalRecord = StoredSignalRecord & { evidenceUrl?: string };

export function signalStateDir(projectRoot: string): string {
  return join(projectRoot, '.ai-sdlc', 'state', 'signals');
}

export function ensureSignalStateDir(projectRoot: string): string {
  const dir = signalStateDir(projectRoot);
  mkdirSync(dir, { recursive: true });
  const ignore = join(dir, '.gitignore');
  if (!existsSync(ignore)) writeFileSync(ignore, '*\n');
  return dir;
}

/** Serialise read-then-write sequences across processes (daily cap, quarantine). */
export async function withSignalStoreLock<T>(
  projectRoot: string,
  fn: () => T | Promise<T>,
): Promise<T> {
  const lock = join(ensureSignalStateDir(projectRoot), '.lock');
  const deadline = now().getTime() + LOCK_WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx'));
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const at = now().getTime();
      const age = at - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? at);
      if (age > LOCK_STALE_MS) unlinkSync(lock);
      else if (at > deadline) {
        throw new Error(`signal store is locked: ${lock}`, { cause: err });
      } else await new Promise((done) => setTimeout(done, 50));
    }
  }
  try {
    return await fn();
  } finally {
    unlinkSync(lock);
  }
}

export function readSignalRecords(projectRoot: string): PersistedSignalRecord[] {
  const path = join(signalStateDir(projectRoot), 'signals.jsonl');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as PersistedSignalRecord);
}

export function appendSignalRecord(projectRoot: string, record: PersistedSignalRecord): void {
  const dir = ensureSignalStateDir(projectRoot);
  appendFileSync(join(dir, 'signals.jsonl'), `${JSON.stringify(record)}\n`);
}

export function recordToSignal(record: PersistedSignalRecord): RawSignal {
  return {
    sourceId: record.sourceId,
    sourceTimestamp: new Date(record.sourceTimestampIso),
    customerId: record.customerId,
    customerTier: record.customerTier as CustomerTier | undefined,
    payload: record.payload,
    metadata: record.metadata,
    attestedBy: record.attestedBy,
    attestedAt: record.attestedAtIso ? new Date(record.attestedAtIso) : undefined,
    evidenceUrl: record.evidenceUrl,
    region: record.residencyRegion === 'unknown' ? undefined : record.residencyRegion,
  };
}

export function writeSignalReport(projectRoot: string, stamp: Date, report: unknown): string {
  const dir = join(ensureSignalStateDir(projectRoot), 'reports');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${stamp.toISOString().replace(/[:.]/g, '')}.json`);
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  return path;
}

interface QuarantineFile {
  entries: Array<
    Omit<QuarantineEntry, 'quarantinedAt' | 'expiresAt'> & {
      quarantinedAt: string;
      expiresAt: string;
    }
  >;
  released: string[];
}

/**
 * `QuarantineStore` backed by `quarantine.json`. A signal is quarantined at
 * most once: a later detector run never re-quarantines one the operator
 * released, and never extends an expiry.
 */
export class FileQuarantineStore extends InMemoryQuarantineStore {
  private readonly path: string;
  private readonly data: QuarantineFile;
  /** Entries added by this process. */
  added = 0;

  constructor(private readonly projectRoot: string) {
    super();
    this.path = join(signalStateDir(projectRoot), 'quarantine.json');
    this.data = existsSync(this.path)
      ? (JSON.parse(readFileSync(this.path, 'utf8')) as QuarantineFile)
      : { entries: [], released: [] };
    for (const e of this.data.entries) {
      super.quarantine({
        ...e,
        quarantinedAt: new Date(e.quarantinedAt),
        expiresAt: new Date(e.expiresAt),
      });
    }
    for (const id of this.data.released) super.release(id);
  }

  override quarantine(entry: QuarantineEntry): void {
    if (this.data.entries.some((e) => e.sourceId === entry.sourceId)) return;
    super.quarantine(entry);
    this.data.entries.push({
      ...entry,
      quarantinedAt: entry.quarantinedAt.toISOString(),
      expiresAt: entry.expiresAt.toISOString(),
    });
    this.added += 1;
    this.save();
  }

  override release(decisionId: string, releasedAt?: Date): QuarantineEntry[] {
    if (this.data.released.includes(decisionId)) return [];
    const matched = super.release(decisionId, releasedAt);
    if (matched.length === 0) return matched;
    this.data.released.push(decisionId);
    this.save();
    return matched;
  }

  private save(): void {
    ensureSignalStateDir(this.projectRoot);
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`);
    renameSync(tmp, this.path);
  }
}
