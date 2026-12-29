/**
 * The answer seam shared by the `answer` subcommand and the local control service (RFC-0066 phase 1).
 *
 * @module cli/decisions-answer
 */

import type { DecisionEvent, OperatorPromptEvidence } from '../decisions/decision-record.js';
import {
  checkOperatorPrompt,
  resolveCallerTranscript,
  type CallerTranscript,
} from '../decisions/operator-prompt.js';
import {
  answerAuthority,
  answerReplacementRefusal,
  claimedAuthorityRefusal,
  verifiedAuthority,
} from '../decisions/answer-authority.js';
import { findRemoteLedger } from './file.js';
import { existsSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import {
  decisionCatalogDisabledMessage,
  isDecisionCatalogEnabled,
  makeOperatorAnsweredEvent,
  projectDecision,
  skippedFilesNote,
} from '../decisions/index.js';
import {
  formatEvidenceRefusal,
  checkLedgerText,
  recordOptionsOf,
  EVIDENCE_CHECK_COMMAND,
  formatEvidenceFailures,
} from '../decisions/evidence-ledger.js';
import { isFrameworkLatePrAlarm } from '../decisions/projection.js';
import { persistDecisionLog } from '../decisions/remote-persist.js';
import {
  afterAnswer,
  answerRefusal,
  lookupCaller,
  createSystemChainDeps,
  type ChainDeps,
} from '../decisions/escalation-chain.js';
import {
  AnswerRefused,
  attributionRefusal,
  decisionLedgerRel,
  checkPassingLedger,
  storeLedgerLocally,
  appendLocally,
  readDraft,
  ledgerWithDraft,
  readStructure,
  type RecordScope,
} from './decisions-ledger.js';

/**
 * AISDLC-1500: the ledger `add` recorded for `decisionId`, wherever it put it, checked as in
 * {@link checkPassingLedger}. The first local copy under `roots` wins; else origin/main,
 * else the open add filing branch. Returns its text; refuses naming every place searched.
 */
export function checkRecordedLedger(
  what: string,
  decisionId: string,
  roots: string[],
  repoRoot: string,
  record: RecordScope = { recordId: decisionId },
): string {
  const rel = decisionLedgerRel(decisionId);
  const local = [...new Set(roots.map((d) => joinPath(d, rel)))];
  const localPath = local.find((p) => existsSync(p));
  if (localPath !== undefined) return checkPassingLedger(what, localPath, repoRoot, record);
  const remote = findRemoteLedger(repoRoot, decisionId, rel);
  if (remote.found === null) {
    const searched = [...local, ...remote.searched].join('; ');
    throw new AnswerRefused(
      `${what}: refused, no passing evidence ledger. ${formatEvidenceRefusal(
        local[local.length - 1]!,
        [{ entry: 'ledger', reason: `not found; searched: ${searched}` }],
      )}\nOr pass one with --evidence <ledger>.`,
    );
  }
  const r = checkLedgerText(remote.found.text, { ...record, repoRoot });
  if (!r.ok) {
    throw new AnswerRefused(
      `${what}: refused, no passing evidence ledger. evidence ledger ${remote.found.source} fails:\n${formatEvidenceFailures(r.failures)}\nPass a corrected ledger with --evidence <ledger>; check it first with: ${EVIDENCE_CHECK_COMMAND} <ledger>`,
    );
  }
  return remote.found.text;
}

/** What {@link answerDecision} needs; every path is explicit, nothing reads the cwd. */
export interface AnswerDecisionInput {
  /** Project root: the catalog root holding the event log and the evidence ledgers. */
  projectRoot: string;
  decisionId: string;
  optionId: string;
  /** Who answered (required). */
  by?: string;
  /** Why this option was chosen (required). */
  rationale?: string;
  /** AISDLC-1663: a new option this answer adds to the decision; `optionId` must name it. */
  addOption?: { id: string; description: string };
  /** Path of a passing evidence ledger; without it the recorded ledger is used. */
  evidence?: string;
  /** AISDLC-1664: path of the draft the ledger covers; stored in the ledger. */
  draft?: string;
  /** AISDLC-1744: path of the `structure` block; needs `draft`. */
  structure?: string;
  /** Root the event is written under; defaults to `projectRoot`. */
  writeRoot?: string;
  /** Accept a decision that has no local record (the `--file` path validates on origin/main). */
  allowMissingDecision?: boolean;
  /** AISDLC-1576: cap a claimed `by` rank at the verified caller (the CLI sets it). */
  verifyClaim?: boolean;
  /**
   * AISDLC-1612: a typed operator prompt (transcript line uuid and a quote from it) that lets a
   * roster session record `--by operator` at operator rank. Both fields or neither.
   */
  operatorPrompt?: { uuid?: string; quote?: string };
  /** AISDLC-1612: the calling session's transcript; defaults to the harness registry lookup. */
  transcript?: (callerName: string, workDir: string) => CallerTranscript | undefined;
  /** Escalation-chain collaborators; defaults to the real ones. */
  chain?: (workDir: string) => ChainDeps;
  /** Replaces the local append (the `--file` path files the event through cli-file). */
  record?: (
    events: DecisionEvent[],
    ledgerFiles: Array<{ rel: string; content: string }>,
  ) => { path: string; filed: boolean; noPrBranch?: string };
}

export type AnswerDecisionResult =
  | {
      ok: true;
      decisionId: string;
      chosenOptionId: string;
      event: DecisionEvent;
      path: string;
      filed: boolean;
      noPrBranch?: string;
      /** Set when an escalation chain applied: the parked task came back, who was told. */
      unblocked?: boolean;
      notified?: unknown;
    }
  | { ok: false; reason: string };

/**
 * Answer a decision: attribution, refusal rules, evidence ledger, event append. The one
 * path behind the answer subcommand and the local control service. Never prints or exits.
 */
export function answerDecision(input: AnswerDecisionInput): AnswerDecisionResult {
  const id = input.decisionId;
  const optionId = input.optionId;
  const workDir = input.writeRoot ?? input.projectRoot;
  const refuse = (reason: string): AnswerDecisionResult => ({ ok: false, reason });
  if (!/^DEC-\d{4,}$/.test(id)) return refuse(`invalid decision id: ${id} — expected DEC-NNNN`);
  const attribution = attributionRefusal(input.by, input.rationale);
  if (attribution !== null) return refuse(attribution);
  if (!isDecisionCatalogEnabled()) {
    return refuse(
      decisionCatalogDisabledMessage() +
        '\n[cli-decisions] answer: refusing to mutate the event log while the flag is off.',
    );
  }
  const decision = projectDecision(id, { workDir });
  if (decision === null && !input.allowMissingDecision) {
    return refuse(`decision not found: ${id}${skippedFilesNote(id, { workDir })}`);
  }
  if (decision?.status.lifecycle === 'withdrawn') {
    return refuse(`${id} is already withdrawn — refusing to answer.`);
  }
  // AISDLC-1576: the claimed --by may not outrank the verified caller (DEC-0039); the CLI opts in.
  // AISDLC-1612: the scribe is that verified caller; a typed operator prompt delegates operator rank.
  let recordedBy: string | undefined;
  let delegated: OperatorPromptEvidence | undefined;
  const cited = input.operatorPrompt;
  if (cited !== undefined && !input.verifyClaim) {
    return refuse(
      '--operator-prompt needs the caller identity check (use the cli-decisions answer command)',
    );
  }
  if (input.verifyClaim) {
    let lookup: ReturnType<typeof lookupCaller>;
    try {
      lookup = lookupCaller((input.chain ?? createSystemChainDeps)(workDir));
    } catch {
      lookup = { caller: null, error: 'identity unavailable' };
    }
    recordedBy = lookup.error !== undefined ? 'unverified' : (lookup.caller?.name ?? 'terminal');
    let verified = verifiedAuthority(lookup);
    if (cited !== undefined) {
      if (!cited.uuid || !cited.quote) {
        return refuse('--operator-prompt and --quote must be given together');
      }
      if (answerAuthority(String(input.by)) !== 2) {
        return refuse('--operator-prompt applies only to an operator answer (--by operator)');
      }
      if (lookup.caller === null) {
        return refuse(
          '--operator-prompt applies to a roster session; a caller outside the roster already answers as the operator',
        );
      }
      const check = checkOperatorPrompt({
        uuid: cited.uuid,
        quote: cited.quote,
        openedAt: decision?.metadata.created,
        transcript: (input.transcript ?? defaultTranscript)(lookup.caller.name, workDir),
      });
      if (!check.ok) return refuse(check.reason);
      delegated = check.evidence;
      verified = 2;
    }
    const claimRefusal = claimedAuthorityRefusal(String(input.by), verified);
    if (claimRefusal) return refuse(claimRefusal);
  }
  if (decision?.status.lifecycle === 'answered' && decision.status.answeredOptionId) {
    // AISDLC-1576: a later answer may reverse an earlier one, by the same or higher authority.
    const reversal = answerReplacementRefusal(
      id,
      { optionId: decision.status.answeredOptionId, by: decision.status.answeredBy },
      { optionId, by: String(input.by) },
    );
    if (reversal) return refuse(reversal);
  }
  const added = input.addOption;
  if (added !== undefined) {
    if (!decision) return refuse(`decision not found: ${id}`);
    if (added.id !== optionId || added.description.trim() === '') {
      return refuse('a new option needs the chosen id and a description');
    }
    if (decision.spec.options.some((o) => o.id === added.id)) {
      return refuse(`${id} already has option ${added.id}`);
    }
  } else if (decision && !decision.spec.options.some((o) => o.id === optionId)) {
    return refuse(
      `optionId "${optionId}" is not declared on ${id} — valid options: ${decision.spec.options.map((o) => o.id).join(', ')}`,
    );
  }
  // RFC-0051: an escalated decision is answered only by the tier that owns it.
  const tier = decision?.status.escalationTier;
  const chain = tier !== undefined ? (input.chain ?? createSystemChainDeps)(workDir) : undefined;
  if (tier !== undefined && chain !== undefined && delegated === undefined) {
    const who = lookupCaller(chain);
    const refusal = answerRefusal(tier, who.caller, who.error);
    if (refusal) return refuse(`cannot answer ${id}: ${refusal}`);
  }
  // AISDLC-1452 decision gate: no answer without a passing ledger. AISDLC-1840: except a late-pr
  // alarm the framework opened, when no ledger, draft or structure is given.
  const supplied = typeof input.evidence === 'string' && input.evidence.trim() !== '';
  const exempt =
    decision !== null &&
    isFrameworkLatePrAlarm(decision) &&
    !supplied &&
    input.draft === undefined &&
    input.structure === undefined;
  let ledgerText: string | undefined;
  // AISDLC-1744: the option coverage of a `structure` block is checked against this record.
  const scope: RecordScope = { recordId: id };
  if (decision) {
    const options = recordOptionsOf(decision);
    if (added !== undefined) options.added = [...(options.added ?? []), added.id];
    scope.recordOptions = options;
  }
  try {
    const what = `answer ${id}`;
    const structure =
      input.structure === undefined ? undefined : readStructure(what, input.structure, input.draft);
    const draftText = input.draft === undefined ? undefined : readDraft(what, input.draft);
    const checkScope: RecordScope = { ...scope, draftText };
    if (supplied) {
      ledgerText = checkPassingLedger(what, String(input.evidence), input.projectRoot, checkScope);
    } else if (!exempt) {
      const roots = [workDir, input.projectRoot];
      ledgerText = checkRecordedLedger(what, id, roots, input.projectRoot, checkScope);
    }
    if (draftText !== undefined && ledgerText !== undefined) {
      ledgerText = ledgerWithDraft(
        what,
        ledgerText,
        draftText,
        input.projectRoot,
        scope,
        structure,
      );
    }
  } catch (e) {
    if (e instanceof AnswerRefused) return refuse(e.message);
    throw e;
  }
  const event = makeOperatorAnsweredEvent({
    decisionId: id,
    chosenOptionId: optionId,
    rationale: String(input.rationale),
    by: String(input.by),
    ...(recordedBy !== undefined ? { recordedBy } : {}),
    ...(delegated !== undefined ? { operatorPrompt: delegated } : {}),
    ...(added !== undefined ? { addedOption: added } : {}),
  });
  // The ledger to file with the answer: one the caller supplied or added a draft to.
  const stored = supplied || input.draft !== undefined ? ledgerText : undefined;
  const ledgerFiles = stored !== undefined ? [{ rel: decisionLedgerRel(id), content: stored }] : [];
  let recorded: { path: string; filed: boolean; noPrBranch?: string };
  try {
    if (input.record) {
      recorded = input.record([event], ledgerFiles);
    } else {
      const path = appendLocally([event], workDir);
      persistDecisionLog({ workDir });
      if (stored !== undefined) storeLedgerLocally(workDir, id, stored, input.projectRoot);
      recorded = { path, filed: false };
    }
  } catch (e) {
    return refuse((e as Error).message);
  }
  const after = chain && decision ? afterAnswer(chain, decision) : undefined;
  return {
    ok: true,
    decisionId: id,
    chosenOptionId: optionId,
    event,
    ...recorded,
    ...(after ? { unblocked: after.unblocked, notified: after.notify } : {}),
  };
}

function defaultTranscript(name: string, workDir: string): CallerTranscript | undefined {
  return resolveCallerTranscript(name, workDir);
}
