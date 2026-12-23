/**
 * AISDLC-1700: which unresolved Open Questions of an RFC have a decision record.
 * The RFC stays the source of the question text (RFC-0035 OQ-7); a record refers
 * to its question by `scope: rfc:RFC-NNNN` and a summary that starts with
 * `RFC-NNNN OQ-<id>`. A record in any lifecycle state counts.
 *
 * @module decisions/rfc-oq-records
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { findUnresolvedOqEntries, oqId } from '../dor/upstream-oq-gate.js';
import type { Decision } from './decision-record.js';
import { decisionLedgerRel } from './evidence-ledger.js';

/** An unresolved question with the id its record is matched by. */
export interface RfcQuestion {
  id: string;
  line: number;
  /** The question line without Markdown markers. */
  title: string;
}

const MAX_TITLE = 160;

/** `RFC-NNNN OQ-1`, `RFC-NNNN OQ-1 and OQ-2`: the leading run of question ids. */
function summaryIds(summary: string, rfcId: string): string[] {
  const run = summary.match(
    new RegExp(
      `^\\s*${rfcId}\\s+((?:(?:OQ-?|Q)\\d+(?:\\.\\d+)*(?:\\s*(?:,|and|&|\\+|/)\\s*)?)+)`,
      'i',
    ),
  );
  return [...(run?.[1] ?? '').matchAll(/(?:OQ-?|Q)(\d+(?:\.\d+)*)/gi)].map((m) => m[1] as string);
}

/** Ids of the questions of `rfcId` that have a record. */
export function recordedOqIds(decisions: Decision[], rfcId: string): Set<string> {
  const scope = `rfc:${rfcId}`.toLowerCase();
  return new Set(
    decisions
      .filter((d) => d.metadata.scope.toLowerCase() === scope)
      .flatMap((d) => summaryIds(d.spec.summary, rfcId)),
  );
}

/** Unresolved questions of the RFC with no record, one per id, in file order. */
export function findUnrecordedOqs(
  rfcContent: string,
  rfcId: string,
  decisions: Decision[],
): RfcQuestion[] {
  const seen = recordedOqIds(decisions, rfcId);
  const out: RfcQuestion[] = [];
  for (const e of findUnresolvedOqEntries(rfcContent)) {
    const id = oqId(e.text);
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    const title = e.text
      .replace(/^[\s#\-*]+/, '')
      .replace(/\*\*/g, '')
      .replace(/^(?:OQ-?|Q)?\d+(?:\.\d+)*[\s\-—:.]*/i, '')
      .slice(0, MAX_TITLE)
      .trim();
    out.push({ id, line: e.line, title });
  }
  return out;
}

/** An open RFC question that no evidence ledger covers yet. */
export function isNotResearched(decision: Decision, projectRoot: string): boolean {
  return (
    decision.metadata.source === 'rfc-open-question' &&
    decision.status.lifecycle === 'open' &&
    !existsSync(join(projectRoot, decisionLedgerRel(decision.metadata.id)))
  );
}
