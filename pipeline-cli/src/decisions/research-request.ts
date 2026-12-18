/**
 * AISDLC-1662: the research request of an open decision. The control app records a request and
 * reads a status; it starts no agent. The planner sees open requests in `cli-hierarchy orient`,
 * marks a run `running` or `failed` on the same record, and attaches the ledger with
 * `cli-decisions evidence attach`. One file per decision, next to the dispatch board.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { now } from '../clock.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board-dir.js';
import { checkLedgerText, decisionLedgerRel } from './evidence-ledger.js';
import { projectDecision } from './projection.js';

/** The folder of the request records, under the board directory. */
export const RESEARCH_DIR_NAME = 'research';

/** The longest note, session name or failure reason a record keeps. */
export const MAX_RESEARCH_TEXT = 4000;

const DECISION_ID_RE = /^DEC-\d{4,}$/;

export interface ResearchRecord {
  schemaVersion: 'v1';
  decisionId: string;
  status: 'requested' | 'running' | 'failed';
  requestedAt: string;
  requestedBy: string;
  note?: string;
  startedAt?: string;
  session?: string;
  failedAt?: string;
  reason?: string;
}

/** Where the records live: the project's board, or the board directory given. */
export interface ResearchTarget {
  projectRoot: string;
  boardDir?: string;
}

export type ResearchState =
  | { state: 'none'; decisionId: string }
  | { state: 'requested'; decisionId: string; requestedAt: string; note?: string }
  | {
      state: 'running';
      decisionId: string;
      requestedAt: string;
      startedAt: string;
      session: string;
    }
  | { state: 'failed'; decisionId: string; failedAt: string; reason: string }
  | { state: 'ledger'; decisionId: string; ok: boolean };

export type ResearchWrite = { ok: true; record: ResearchRecord } | { ok: false; reason: string };

function researchDir(target: ResearchTarget): string {
  return join(target.boardDir ?? join(target.projectRoot, DEFAULT_BOARD_DIR), RESEARCH_DIR_NAME);
}

function recordPath(target: ResearchTarget, decisionId: string): string {
  return join(researchDir(target), `${decisionId}.json`);
}

/** The request record of a decision; null when there is none or it cannot be read. */
export function readResearchRecord(
  target: ResearchTarget,
  decisionId: string,
): ResearchRecord | null {
  if (!DECISION_ID_RE.test(decisionId)) return null;
  try {
    const r = JSON.parse(readFileSync(recordPath(target, decisionId), 'utf8')) as ResearchRecord;
    const known = r?.status === 'requested' || r?.status === 'running' || r?.status === 'failed';
    return known && r.decisionId === decisionId && typeof r.requestedAt === 'string' ? r : null;
  } catch {
    return null;
  }
}

function writeRecord(target: ResearchTarget, record: ResearchRecord): ResearchWrite {
  const file = recordPath(target, record.decisionId);
  mkdirSync(researchDir(target), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(tmp, file);
  return { ok: true, record };
}

/** Why no research may be recorded for this decision, or null when it is open. */
function notOpenReason(target: ResearchTarget, decisionId: string): string | null {
  if (!DECISION_ID_RE.test(decisionId))
    return `invalid decision id: ${decisionId} — expected DEC-NNNN`;
  const decision = projectDecision(decisionId, { workDir: target.projectRoot });
  if (decision === null) return `decision not found: ${decisionId}`;
  if (decision.status.lifecycle !== 'open') {
    return `${decisionId} is ${decision.status.lifecycle}, not open; no research is requested`;
  }
  return null;
}

/** Records a request for research on an open decision; a repeat request replaces the record. */
export function requestResearch(
  input: ResearchTarget & { decisionId: string; by: string; note?: string },
): ResearchWrite {
  const why = notOpenReason(input, input.decisionId);
  if (why) return { ok: false, reason: why };
  const note = input.note?.trim().slice(0, MAX_RESEARCH_TEXT);
  return writeRecord(input, {
    schemaVersion: 'v1',
    decisionId: input.decisionId,
    status: 'requested',
    requestedAt: now().toISOString(),
    requestedBy: input.by,
    ...(note ? { note } : {}),
  });
}

function updateRecord(
  target: ResearchTarget,
  decisionId: string,
  change: (r: ResearchRecord) => ResearchRecord,
): ResearchWrite {
  const why = notOpenReason(target, decisionId);
  if (why) return { ok: false, reason: why };
  const record = readResearchRecord(target, decisionId);
  if (!record) return { ok: false, reason: `${decisionId} has no research request` };
  return writeRecord(target, change(record));
}

/** The planner started a research run for a request. */
export function markResearchRunning(
  input: ResearchTarget & { decisionId: string; session: string },
): ResearchWrite {
  const session = input.session.trim().slice(0, MAX_RESEARCH_TEXT);
  if (!session) return { ok: false, reason: 'a session is required' };
  return updateRecord(input, input.decisionId, ({ failedAt: _f, reason: _r, ...record }) => ({
    ...record,
    status: 'running',
    startedAt: now().toISOString(),
    session,
  }));
}

/** A research run stopped before it attached a ledger. */
export function markResearchFailed(
  input: ResearchTarget & { decisionId: string; reason: string },
): ResearchWrite {
  const reason = input.reason.trim().slice(0, MAX_RESEARCH_TEXT);
  if (!reason) return { ok: false, reason: 'a reason is required' };
  return updateRecord(input, input.decisionId, (record) => ({
    ...record,
    status: 'failed',
    failedAt: now().toISOString(),
    reason,
  }));
}

/** Removes the record once its ledger is attached. */
export function clearResearchRecord(target: ResearchTarget, decisionId: string): void {
  if (DECISION_ID_RE.test(decisionId)) rmSync(recordPath(target, decisionId), { force: true });
}

/** Whether the ledger on disk was written after the request was made, so it answers it. */
function answeredByLedger(ledger: string, record: ResearchRecord): boolean {
  return Math.floor(statSync(ledger).mtimeMs) > Date.parse(record.requestedAt);
}

/**
 * The research state of a decision. A request record counts until a ledger written after it is
 * on disk or its decision is no longer open; with no record the ledger (when there is one) decides.
 */
export function readResearchState(target: ResearchTarget & { decisionId: string }): ResearchState {
  const { decisionId } = target;
  if (!DECISION_ID_RE.test(decisionId)) return { state: 'none', decisionId };
  const ledger = join(target.projectRoot, decisionLedgerRel(decisionId));
  const hasLedger = existsSync(ledger);
  const record = readResearchRecord(target, decisionId);
  if (
    record &&
    !(hasLedger && answeredByLedger(ledger, record)) &&
    notOpenReason(target, decisionId) === null
  ) {
    const { requestedAt } = record;
    if (record.status === 'running') {
      return {
        state: 'running',
        decisionId,
        requestedAt,
        startedAt: record.startedAt ?? requestedAt,
        session: record.session ?? 'unknown',
      };
    }
    if (record.status === 'failed') {
      return {
        state: 'failed',
        decisionId,
        failedAt: record.failedAt ?? requestedAt,
        reason: record.reason ?? 'no reason recorded',
      };
    }
    return {
      state: 'requested',
      decisionId,
      requestedAt,
      ...(record.note ? { note: record.note } : {}),
    };
  }
  if (!hasLedger) return { state: 'none', decisionId };
  let ok = false;
  try {
    ok = checkLedgerText(readFileSync(ledger, 'utf8'), { repoRoot: target.projectRoot }).ok;
  } catch {
    /* an unreadable ledger has not passed */
  }
  return { state: 'ledger', decisionId, ok };
}

/**
 * The requests the planner still has to act on (requested or running), oldest first. A failed run
 * waits for the operator to ask again; a decision that is no longer open needs no research.
 */
export function listOpenResearchRequests(target: ResearchTarget): ResearchRecord[] {
  let names: string[];
  try {
    names = readdirSync(researchDir(target));
  } catch {
    return [];
  }
  const out: ResearchRecord[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const decisionId = name.slice(0, -'.json'.length);
    const record = readResearchRecord(target, decisionId);
    if (!record || record.status === 'failed') continue;
    const state = readResearchState({ ...target, decisionId }).state;
    if (state === 'requested' || state === 'running') out.push(record);
  }
  return out.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
}
