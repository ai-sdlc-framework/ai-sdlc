/**
 * Decision evidence ledger (AISDLC-1451, DEC-0442).
 *
 * The rules live once, in the dependency-free
 * `pipeline-cli/attestation-core/evidence-ledger-core.mjs`, so the governance
 * gate's RFC resolution check can run them with no build (AISDLC-1452). This
 * module re-exports them and supplies the projected Decision Catalog as the
 * default DEC lookup, plus the ledger loading every CLI gate shares.
 *
 * @module decisions/evidence-ledger
 */

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import {
  checkEvidenceLedger as checkCore,
  DECISION_EVIDENCE_DIR,
  parseEvidenceLedger,
  type EvidenceCheckOptions,
  type EvidenceCheckResult,
  type RecordOptions,
} from '../../attestation-core/evidence-ledger-core.mjs';
import type { Decision } from './decision-record.js';
import { isClosedLifecycle, listDecisions } from './projection.js';

export { boundStructure } from './structure-view.js';
export {
  DECISION_EVIDENCE_DIR,
  EVIDENCE_CHECK_COMMAND,
  EVIDENCE_LEDGER_SCHEMA_VERSION,
  QUOTE_LINE_TOLERANCE,
  draftSha256,
  formatEvidenceFailures,
  formatEvidenceRefusal,
  normalizeDraftText,
  type EvidenceCheckOptions,
  type EvidenceCheckResult,
  type EvidenceFailure,
  type RecordOptions,
} from '../../attestation-core/evidence-ledger-core.mjs';

/** Repo-relative path of a decision's filed evidence ledger (AISDLC-1452). */
export function decisionLedgerRel(decisionId: string): string {
  return `${DECISION_EVIDENCE_DIR}/${decisionId}.json`;
}

export interface LedgerCheckOptions extends EvidenceCheckOptions {
  /** The decision the ledger is filed on; default: a `ref` that is a decision id. */
  recordId?: string;
}

/** The options of a record; those an answer added were never researched (AISDLC-1744). */
export function recordOptionsOf(decision: Decision): RecordOptions {
  const added = decision.decisionLog.flatMap((e) =>
    e.type === 'operator-answered' && 'addedOption' in e && e.addedOption
      ? [(e.addedOption as { id: string }).id]
      : [],
  );
  return {
    ids: decision.spec.options.map((o) => o.id).filter((id) => !added.includes(id)),
    added,
  };
}

/** The decision id a filed ledger is named for (`DEC-NNNN.json`). */
export function recordIdFromLedgerPath(path: string): string | undefined {
  return /^(DEC-\d{4,})\.json$/.exec(basename(path))?.[1];
}

/** Check one ledger. Never throws; every problem is one failure naming its entry. */
export function checkEvidenceLedger(
  ledger: unknown,
  opts: LedgerCheckOptions,
): EvidenceCheckResult {
  let catalog: Map<string, Decision> | null = null;
  const decisions = (): Map<string, Decision> =>
    (catalog ??= new Map(
      listDecisions({ workDir: opts.repoRoot }).decisions.map((d) => [d.metadata.id, d]),
    ));
  const decisionExists = opts.decisionExists ?? ((id: string): boolean => decisions().has(id));
  const block = ledger as { structure?: unknown; ref?: unknown } | null;
  let recordOptions = opts.recordOptions;
  let settled = opts.settled;
  if (!recordOptions && block?.structure !== undefined) {
    const id = opts.recordId ?? String(block.ref);
    const record = decisions().get(id);
    if (record) {
      recordOptions = recordOptionsOf(record);
      settled ??= isClosedLifecycle(record.status.lifecycle);
    }
  }
  return checkCore(ledger, {
    ...opts,
    decisionExists,
    ...(recordOptions ? { recordOptions } : {}),
    ...(settled ? { settled } : {}),
  });
}

export interface LoadedLedger extends EvidenceCheckResult {
  /** The ledger file's text, when it could be read (copied verbatim when filed). */
  text: string | null;
}

/** Read and check the ledger at `path`; a missing or unparsable file is one failure. */
export function loadAndCheckLedger(path: string, opts: LedgerCheckOptions): LoadedLedger {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    return {
      ok: false,
      text: null,
      failures: [{ entry: 'ledger', reason: `cannot read: ${(e as Error).message}` }],
    };
  }
  const recordId = opts.recordId ?? recordIdFromLedgerPath(path);
  return checkLedgerText(text, { ...opts, ...(recordId ? { recordId } : {}) });
}

/** Check ledger text read from anywhere (a file or a git ref). */
export function checkLedgerText(text: string, opts: LedgerCheckOptions): LoadedLedger {
  const parsed = parseEvidenceLedger(text);
  if (parsed.failures) return { ok: false, text, failures: parsed.failures };
  return { ...checkEvidenceLedger(parsed.ledger, opts), text };
}
