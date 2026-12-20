/**
 * AISDLC-1663: the "something else" answer of an open decision. The operator writes a free-text
 * answer in the control app; the app records it here and starts no agent. The planner sees open
 * requests in `cli-hierarchy orient` and replies on the same record with an existing option or a
 * new one. Nothing is answered until the operator confirms. One file per decision, next to the
 * dispatch board.
 */

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { now } from '../clock.js';
import { DEFAULT_BOARD_DIR } from '../dispatch/board-dir.js';
import { projectDecision } from './projection.js';

/** The folder of the request records, under the board directory. */
export const PROPOSALS_DIR_NAME = 'proposals';

/** The longest text, condition, description or failure reason a record keeps. */
export const MAX_PROPOSAL_TEXT = 4000;

const DECISION_ID_RE = /^DEC-\d{4,}$/;
const OPTION_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** What the planner proposes: one of the decision's options, or a new one to add to it. */
export type Proposal =
  | { kind: 'option'; optionId: string; condition?: string }
  | { kind: 'new'; optionId: string; description: string };

export interface ProposalRecord {
  schemaVersion: 'v1';
  decisionId: string;
  status: 'requested' | 'proposed' | 'failed';
  requestedAt: string;
  requestedBy: string;
  /** The operator's own words. */
  text: string;
  proposedAt?: string;
  proposal?: Proposal;
  failedAt?: string;
  reason?: string;
}

/** Where the records live: the project's board, or the board directory given. */
export interface ProposalTarget {
  projectRoot: string;
  boardDir?: string;
}

export type ProposalState =
  | { state: 'none'; decisionId: string }
  | { state: 'requested'; decisionId: string; requestedAt: string; text: string }
  | {
      state: 'proposed';
      decisionId: string;
      requestedAt: string;
      text: string;
      proposal: Proposal;
    }
  | { state: 'failed'; decisionId: string; requestedAt: string; text: string; reason: string };

export type ProposalWrite = { ok: true; record: ProposalRecord } | { ok: false; reason: string };

const refuse = (reason: string): ProposalWrite => ({ ok: false, reason });
const clean = (text: string): string => text.trim().slice(0, MAX_PROPOSAL_TEXT);

function proposalsDir(target: ProposalTarget): string {
  return join(target.boardDir ?? join(target.projectRoot, DEFAULT_BOARD_DIR), PROPOSALS_DIR_NAME);
}

function recordPath(target: ProposalTarget, decisionId: string): string {
  return join(proposalsDir(target), `${decisionId}.json`);
}

function validProposal(p: unknown): p is Proposal {
  if (!p || typeof p !== 'object') return false;
  const v = p as Record<string, unknown>;
  if (typeof v.optionId !== 'string' || !OPTION_ID_RE.test(v.optionId)) return false;
  if (v.kind === 'option') return v.condition === undefined || typeof v.condition === 'string';
  return v.kind === 'new' && typeof v.description === 'string' && v.description !== '';
}

/** The record of a decision; null when there is none or it cannot be read. */
export function readProposalRecord(
  target: ProposalTarget,
  decisionId: string,
): ProposalRecord | null {
  if (!DECISION_ID_RE.test(decisionId)) return null;
  try {
    const r = JSON.parse(readFileSync(recordPath(target, decisionId), 'utf8')) as ProposalRecord;
    const known = r?.status === 'requested' || r?.status === 'proposed' || r?.status === 'failed';
    if (!known || r.decisionId !== decisionId) return null;
    if (typeof r.requestedAt !== 'string' || typeof r.text !== 'string') return null;
    return r.status !== 'proposed' || validProposal(r.proposal) ? r : null;
  } catch {
    return null;
  }
}

function writeRecord(target: ProposalTarget, record: ProposalRecord): ProposalWrite {
  const file = recordPath(target, record.decisionId);
  mkdirSync(proposalsDir(target), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(tmp, file);
  return { ok: true, record };
}

/** The open decision, or why nothing may be proposed for it. */
function openDecision(target: ProposalTarget, decisionId: string) {
  if (!DECISION_ID_RE.test(decisionId))
    return { why: `invalid decision id: ${decisionId} — expected DEC-NNNN` };
  const decision = projectDecision(decisionId, { workDir: target.projectRoot });
  if (decision === null) return { why: `decision not found: ${decisionId}` };
  if (decision.status.lifecycle !== 'open') {
    return { why: `${decisionId} is ${decision.status.lifecycle}, not open; it takes no answer` };
  }
  return { decision };
}

/** Records the operator's free-text answer; a repeat replaces the record and any proposal. */
export function requestProposal(
  input: ProposalTarget & { decisionId: string; by: string; text: string },
): ProposalWrite {
  const { why } = openDecision(input, input.decisionId);
  if (why) return refuse(why);
  const text = clean(input.text);
  if (!text) return refuse('a text is required');
  return writeRecord(input, {
    schemaVersion: 'v1',
    decisionId: input.decisionId,
    status: 'requested',
    requestedAt: now().toISOString(),
    requestedBy: input.by,
    text,
  });
}

/**
 * The request a reply belongs to. `requestedAt` names the text that was read, so a reply to an
 * earlier text is never attached to a later one. A proposal the operator may be looking at is
 * never replaced.
 */
function pending(
  target: ProposalTarget,
  decisionId: string,
  requestedAt: string,
): { record: ProposalRecord } | { why: string } {
  const record = readProposalRecord(target, decisionId);
  if (!record) return { why: `${decisionId} has no proposal request` };
  if (record.requestedAt !== requestedAt) {
    return { why: `${decisionId}: the request changed (now ${record.requestedAt}); read it again` };
  }
  if (record.status === 'proposed') {
    return { why: `${decisionId} already has a proposal waiting for the operator` };
  }
  return { record };
}

/** The planner's reply: an existing option of the decision, or a new one. */
export function proposeAnswer(
  input: ProposalTarget & { decisionId: string; requestedAt: string; proposal: Proposal },
): ProposalWrite {
  const open = openDecision(input, input.decisionId);
  if (!open.decision) return refuse(open.why);
  const found = pending(input, input.decisionId, input.requestedAt);
  if (!('record' in found)) return refuse(found.why);
  const { optionId } = input.proposal;
  if (!OPTION_ID_RE.test(optionId)) return refuse(`invalid option id: ${optionId}`);
  const ids = open.decision.spec.options.map((o) => o.id);
  let proposal: Proposal;
  if (input.proposal.kind === 'option') {
    if (!ids.includes(optionId)) {
      return refuse(`${input.decisionId} has no option ${optionId}; options: ${ids.join(', ')}`);
    }
    const condition = clean(input.proposal.condition ?? '');
    proposal = { kind: 'option', optionId, ...(condition ? { condition } : {}) };
  } else {
    if (ids.includes(optionId)) return refuse(`${input.decisionId} already has option ${optionId}`);
    const description = clean(input.proposal.description);
    if (!description) return refuse('a description is required for a new option');
    proposal = { kind: 'new', optionId, description };
  }
  const { failedAt: _f, reason: _r, ...record } = found.record;
  return writeRecord(input, {
    ...record,
    status: 'proposed',
    proposedAt: now().toISOString(),
    proposal,
  });
}

/** The planner could not propose an answer; the operator sees why and may send again. */
export function markProposalFailed(
  input: ProposalTarget & { decisionId: string; requestedAt: string; reason: string },
): ProposalWrite {
  const open = openDecision(input, input.decisionId);
  if (!open.decision) return refuse(open.why);
  const found = pending(input, input.decisionId, input.requestedAt);
  if (!('record' in found)) return refuse(found.why);
  const reason = clean(input.reason);
  if (!reason) return refuse('a reason is required');
  return writeRecord(input, {
    ...found.record,
    status: 'failed',
    failedAt: now().toISOString(),
    reason,
  });
}

/** Removes the record: the operator confirmed it or rejected it. */
export function clearProposalRecord(target: ProposalTarget, decisionId: string): void {
  if (DECISION_ID_RE.test(decisionId)) rmSync(recordPath(target, decisionId), { force: true });
}

/** The state the app shows. A record of a decision that is no longer open counts for nothing. */
export function readProposalState(target: ProposalTarget & { decisionId: string }): ProposalState {
  const { decisionId } = target;
  const record = readProposalRecord(target, decisionId);
  if (!record || !openDecision(target, decisionId).decision) return { state: 'none', decisionId };
  const { requestedAt, text } = record;
  if (record.status === 'proposed') {
    return { state: 'proposed', decisionId, requestedAt, text, proposal: record.proposal! };
  }
  if (record.status === 'failed') {
    const reason = record.reason ?? 'no reason recorded';
    return { state: 'failed', decisionId, requestedAt, text, reason };
  }
  return { state: 'requested', decisionId, requestedAt, text };
}

/** The requests the planner still has to reply to, oldest first. */
export function listOpenProposalRequests(target: ProposalTarget): ProposalRecord[] {
  let names: string[];
  try {
    names = readdirSync(proposalsDir(target));
  } catch {
    return [];
  }
  const out: ProposalRecord[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const record = readProposalRecord(target, name.slice(0, -'.json'.length));
    if (record?.status !== 'requested') continue;
    if (openDecision(target, record.decisionId).decision) out.push(record);
  }
  return out.sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
}
