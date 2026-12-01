/**
 * AISDLC-1491 — record decisions made before the catalog existed (ADRs, dated
 * tables, numbered plan rows) as catalog records in one batch.
 *
 * Each item becomes a `decision-opened` plus an `operator-answered` event dated
 * at the item's original date, with source `historical-import` and the old file
 * and ref on the record. A `supersedes` ref inside the batch adds a `superseded`
 * event to the record it names. The batch is all or nothing: any invalid item
 * refuses the whole batch. Re-running a batch that is already imported writes
 * nothing and returns the same ref-to-DEC-id map.
 *
 * @module decisions/historical-import
 */

import type { DecisionEvent, DecisionOpenedEvent } from './decision-record.js';
import { now as clockNow } from '../clock.js';
import { formatDecisionId } from './decision-record.js';
import {
  makeDecisionOpenedEvent,
  makeOperatorAnsweredEvent,
  makeSupersededEvent,
} from './event-log.js';

/** One historical decision, as written in the import file. */
export interface HistoricalImportItem {
  date: string;
  by: string;
  summary: string;
  decision: string;
  rationale?: string;
  source: { file: string; ref: string };
  /** The `source.ref` of an earlier item in the same batch that this decision overruled. */
  supersedes?: string;
}

/** The single option every imported record carries; it holds the item's `decision`. */
export const IMPORTED_OPTION_ID = 'decided';

export class ImportRefusal extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** Original date of an item as a Date, or null when it is not a valid date. */
export function importDate(date: string): Date | null {
  if (!DATE.test(date)) return null;
  const ms = Date.parse(date.length === 10 ? `${date}T00:00:00.000Z` : date);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

/**
 * Parse and check a batch. Throws {@link ImportRefusal} listing every problem
 * (missing date/by/summary/decision/source, bad or future date, duplicate ref,
 * unknown or later `supersedes` ref) so nothing is written for a bad batch.
 */
export function parseImportItems(raw: unknown, now: Date = clockNow()): HistoricalImportItem[] {
  if (!Array.isArray(raw)) throw new ImportRefusal('import file must hold a JSON array of items');
  if (raw.length === 0) throw new ImportRefusal('import file holds no items');
  const problems: string[] = [];
  const items: HistoricalImportItem[] = [];
  raw.forEach((value, i) => {
    const at = `item ${i + 1}`;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      problems.push(`${at}: not an object`);
      return;
    }
    const r = value as Record<string, unknown>;
    const src = r.source as Record<string, unknown> | undefined;
    const label = src && nonEmpty(src.ref) ? `${at} (${src.ref})` : at;
    for (const key of ['date', 'by', 'summary', 'decision'] as const) {
      if (!nonEmpty(r[key])) problems.push(`${label}: ${key} is missing`);
    }
    if (nonEmpty(r.date)) {
      const d = importDate(r.date);
      if (d === null) problems.push(`${label}: date "${r.date}" is not a YYYY-MM-DD or ISO date`);
      else if (d.getTime() > now.getTime())
        problems.push(`${label}: date ${r.date} is in the future`);
    }
    if (r.rationale !== undefined && typeof r.rationale !== 'string') {
      problems.push(`${label}: rationale must be a string`);
    }
    if (!src || typeof src !== 'object' || !nonEmpty(src.file) || !nonEmpty(src.ref)) {
      problems.push(`${label}: source must be {file, ref}`);
    }
    if (r.supersedes !== undefined && !nonEmpty(r.supersedes)) {
      problems.push(`${label}: supersedes must be a ref`);
    }
    items.push(r as unknown as HistoricalImportItem);
  });
  if (problems.length > 0) throw new ImportRefusal(problems.join('\n'));

  const byRef = new Map<string, HistoricalImportItem>();
  for (const it of items) {
    if (byRef.has(it.source.ref)) problems.push(`ref ${it.source.ref} appears more than once`);
    byRef.set(it.source.ref, it);
  }
  const superseded = new Set<string>();
  for (const it of items) {
    if (it.supersedes === undefined) continue;
    const target = byRef.get(it.supersedes);
    if (!target) {
      problems.push(`${it.source.ref}: supersedes unknown ref ${it.supersedes}`);
    } else if (target === it) {
      problems.push(`${it.source.ref}: supersedes itself`);
    } else if (importDate(target.date)!.getTime() > importDate(it.date)!.getTime()) {
      problems.push(`${it.source.ref}: supersedes ${it.supersedes}, which is dated later`);
    } else if (superseded.has(it.supersedes)) {
      problems.push(`${it.supersedes} is superseded by more than one item`);
    }
    superseded.add(it.supersedes);
  }
  if (problems.length > 0) throw new ImportRefusal(problems.join('\n'));
  return items;
}

const keyOf = (file: string, ref: string): string => `${file}\u0000${ref}`;

/** `file + ref` of every record already imported, mapped to its DEC id. */
export function importedRecords(events: readonly DecisionEvent[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of events) {
    if (e.type !== 'decision-opened') continue;
    const f = (e as DecisionOpenedEvent).importedFrom;
    if (f) out.set(keyOf(f.file, f.ref), e.decisionId);
  }
  return out;
}

export interface ImportPlan {
  /** True when every item was imported before: nothing to write. */
  alreadyImported: boolean;
  /** `source.ref` to DEC id, in batch order. */
  map: Record<string, string>;
  /** Events to write, in order (empty when already imported). */
  events: DecisionEvent[];
}

/**
 * Build the events for a checked batch. `firstId` is called once, only when
 * something is written, and ids run on from it. A batch where some refs are
 * already imported and some are not is refused, naming the imported refs.
 */
export function planHistoricalImport(
  items: readonly HistoricalImportItem[],
  existing: Map<string, string>,
  firstId: () => string,
  now: Date = clockNow(),
): ImportPlan {
  const done = items.filter((it) => existing.has(keyOf(it.source.file, it.source.ref)));
  if (done.length === items.length) {
    const map: Record<string, string> = {};
    for (const it of items)
      map[it.source.ref] = existing.get(keyOf(it.source.file, it.source.ref))!;
    return { alreadyImported: true, map, events: [] };
  }
  if (done.length > 0) {
    throw new ImportRefusal(
      `already imported: ${done.map((it) => `${it.source.file} ${it.source.ref} (${existing.get(keyOf(it.source.file, it.source.ref))})`).join(', ')}`,
    );
  }
  const start = Number.parseInt(firstId().replace(/^DEC-/, ''), 10);
  const map: Record<string, string> = {};
  items.forEach((it, i) => (map[it.source.ref] = formatDecisionId(start + i)));
  const importedAt = now.toISOString();
  const events: DecisionEvent[] = [];
  for (const it of items) {
    const decisionId = map[it.source.ref];
    const date = importDate(it.date)!;
    events.push(
      makeDecisionOpenedEvent({
        decisionId,
        source: 'historical-import',
        scope: `import:${it.source.file}`,
        summary: it.summary,
        options: [{ id: IMPORTED_OPTION_ID, description: it.decision }],
        importedFrom: { file: it.source.file, ref: it.source.ref, importedAt },
        by: it.by,
        now: date,
      }),
      makeOperatorAnsweredEvent({
        decisionId,
        chosenOptionId: IMPORTED_OPTION_ID,
        ...(nonEmpty(it.rationale) ? { rationale: it.rationale } : {}),
        by: it.by,
        now: date,
      }),
    );
  }
  for (const it of items) {
    if (it.supersedes === undefined) continue;
    events.push(
      makeSupersededEvent({
        decisionId: map[it.supersedes],
        supersededBy: map[it.source.ref],
        reason: `superseded by ${it.source.ref} (historical import)`,
        by: it.by,
        now: importDate(it.date)!,
      }),
    );
  }
  return { alreadyImported: false, map, events };
}
