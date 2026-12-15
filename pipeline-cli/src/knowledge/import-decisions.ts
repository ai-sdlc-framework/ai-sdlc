/**
 * Seed the knowledge store from the decision catalog (AISDLC-1628).
 *
 * One `decisions`-trunk `decision` entry per answered decision. The entry id derives from the
 * decision id, so a re-run over an unchanged catalog writes nothing. A decision superseded by
 * an answered one is kept as an entry marked `status: superseded`, and the newer entry carries a
 * `supersedes` relation to it. Entries are `inferred` with a `reverify` note: the catalog is a
 * record of what was decided, and nothing here re-checks it.
 */
import { join } from 'node:path';
import type { Decision } from '../decisions/decision-record.js';
import { hashValue } from './entry.js';
import { countIngestWrite, emptyIngestCounts, ingestEntry } from './ingest-write.js';
import type { IngestWriteCounts } from './ingest-write.js';
import type { KnowledgeStore } from './knowledge-store.js';

export interface ImportDecisionsResult extends IngestWriteCounts {
  unchanged: number;
}

export const DECISION_IMPORT_SOURCE = '.ai-sdlc/_decisions';
export const DECISION_IMPORT_CONFIDENCE = 0.8;
const TRUNK = 'decisions';

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Entry id for a decision id (`DEC-0001` becomes `dec-0001`). */
export function decisionEntryId(decisionId: string): string {
  return decisionId.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function decisionValue(d: Decision): string {
  const summary = oneLine(d.spec.summary);
  const chosen = d.status.answeredOptionId
    ? d.spec.options.find((o) => o.id === d.status.answeredOptionId)
    : undefined;
  if (d.status.lifecycle === 'superseded') {
    return `${summary} (superseded by ${String(d.status.supersededBy)})`;
  }
  const choice = chosen ? oneLine(chosen.description ?? chosen.id) : d.status.answeredOptionId;
  return `${summary} Chosen: ${String(choice)}`;
}

/** Pure projection of the catalog into the entry fields the import writes, in id order. */
export function decisionImportFields(
  decisions: Map<string, Decision>,
  observed: string,
): Record<string, unknown>[] {
  const answered = (id: string): boolean => decisions.get(id)?.status.lifecycle === 'answered';
  const supersededOf = new Map<string, string[]>();
  const live: Decision[] = [];
  for (const d of decisions.values()) {
    const by = d.status.supersededBy;
    if (d.status.lifecycle === 'answered') live.push(d);
    else if (d.status.lifecycle === 'superseded' && by && answered(by)) {
      live.push(d);
      supersededOf.set(by, [...(supersededOf.get(by) ?? []), d.metadata.id]);
    }
  }
  return live
    .sort((a, b) => a.metadata.id.localeCompare(b.metadata.id))
    .map((d) => {
      const id = d.metadata.id;
      const value = decisionValue(d);
      const fields: Record<string, unknown> = {
        id: decisionEntryId(id),
        trunk: TRUNK,
        type: 'decision',
        value,
        confidence: DECISION_IMPORT_CONFIDENCE,
        authority: 'inferred',
        scope: 'internal',
        source: DECISION_IMPORT_SOURCE,
        observed,
        decay: 'durable',
        relations: (supersededOf.get(id) ?? [])
          .sort()
          .map((old) => ({ type: 'supersedes', target: decisionEntryId(old) })),
        contentHash: hashValue(value),
        proof: `decision-id:${id}`,
        reverify: `Re-check ${id} in the decision catalog (${DECISION_IMPORT_SOURCE}); this entry is a copy of its answer.`,
      };
      if (d.status.lifecycle === 'superseded') fields.status = 'superseded';
      return fields;
    });
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Write the import through the store; entries already equal on disk (bar `observed`) are skipped. */
export async function importDecisions(
  store: KnowledgeStore,
  decisions: Map<string, Decision>,
  opts: { observed: string; principal: string; report?: (line: string) => void },
): Promise<ImportDecisionsResult> {
  const result: ImportDecisionsResult = { ...emptyIngestCounts(), unchanged: 0 };
  const report = opts.report ?? ((line: string) => process.stderr.write(`${line}\n`));
  for (const fields of decisionImportFields(decisions, opts.observed)) {
    const path = join(TRUNK, `${String(fields.id)}.md`);
    const prior = store.get(String(fields.id), { scope: 'tracked', path });
    if (
      prior &&
      Object.entries(fields).every(([k, v]) => k === 'observed' || same(prior.fields[k], v))
    ) {
      result.unchanged++;
      continue;
    }
    const r = await ingestEntry(
      store,
      { fields, body: '\n' },
      { scope: 'tracked', path, principal: opts.principal, exists: prior !== null },
    );
    countIngestWrite(result, r, report);
  }
  return result;
}
