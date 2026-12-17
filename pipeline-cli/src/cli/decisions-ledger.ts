/**
 * Light helpers of the decision answer path: attribution, evidence ledger checks and the local
 * event append. No heavy imports (AISDLC-1658).
 *
 * @module cli/decisions-ledger
 */

import type { DecisionEvent } from '../decisions/decision-record.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join as joinPath } from 'node:path';
import { appendDecisionEvent } from '../decisions/event-log.js';
import {
  DECISION_EVIDENCE_DIR,
  formatEvidenceRefusal,
  loadAndCheckLedger,
} from '../decisions/evidence-ledger.js';

/** Why an answer was refused; thrown by the ledger checks and caught by {@link answerDecision}. */
export class AnswerRefused extends Error {}

/**
 * AISDLC-1405 — every operator-answered write (`answer`, `resolve`) names who
 * answered and why. An answer with no author and no reason reads like a ruling
 * nobody made: DEC-0091 was answered with its fallback that way, against the
 * operator's answer on its re-recorded copy DEC-0092. Returns the refusal, or null.
 */
export function attributionRefusal(by: unknown, rationale: unknown): string | null {
  if (typeof by !== 'string' || by.trim() === '') {
    return '--by is required: name who answered (operator login or session name)';
  }
  if (typeof rationale !== 'string' || rationale.trim() === '') {
    return '--rationale is required: say why this option was chosen';
  }
  return null;
}

/** Repo-relative path of a decision's filed evidence ledger (AISDLC-1452). */
export function decisionLedgerRel(decisionId: string): string {
  return `${DECISION_EVIDENCE_DIR}/${decisionId}.json`;
}

/**
 * AISDLC-1452 decision gate: the ledger at `ledgerPath` must pass the
 * AISDLC-1451 checker, or the check throws {@link AnswerRefused}, naming the failing
 * entries and the re-check command. Returns the ledger text to store with the decision.
 */
export function checkPassingLedger(what: string, ledgerPath: string, repoRoot: string): string {
  const r = loadAndCheckLedger(ledgerPath, { repoRoot });
  if (!r.ok || r.text === null) {
    throw new AnswerRefused(
      `${what}: refused, no passing evidence ledger. ${formatEvidenceRefusal(ledgerPath, r.failures)}`,
    );
  }
  return r.text;
}

/** Store a ledger as the decision's local copy (not --file: the next answer reads it there). */
export function storeLedgerLocally(workDir: string, decisionId: string, text: string): void {
  const dest = joinPath(workDir, decisionLedgerRel(decisionId));
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, text);
}

/** The one place a decision event reaches the local store; returns the last path written. */
export function appendLocally(events: DecisionEvent[], workDir: string): string {
  let path = '';
  for (const e of events) path = appendDecisionEvent(e, { workDir });
  return path;
}

/** Print the refusal and exit. */
export function fail(reason: string, code = 1): never {
  process.stderr.write(`[cli-decisions] error: ${reason}\n`);
  process.exit(code);
}
