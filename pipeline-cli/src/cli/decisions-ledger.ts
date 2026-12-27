/**
 * Light helpers of the decision answer path: attribution, evidence ledger checks and the local
 * event append. No heavy imports (AISDLC-1658).
 *
 * @module cli/decisions-ledger
 */

import type { DecisionEvent } from '../decisions/decision-record.js';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join as joinPath } from 'node:path';
import { appendDecisionEvent } from '../decisions/event-log.js';
import {
  checkLedgerText,
  decisionLedgerRel,
  formatEvidenceFailures,
  formatEvidenceRefusal,
  loadAndCheckLedger,
  type LedgerCheckOptions,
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

export { decisionLedgerRel };

/**
 * Which record a ledger is checked for, for its `structure` block (AISDLC-1744), and the draft
 * its quotes are checked against when the ledger stores none (AISDLC-1791).
 */
export type RecordScope = Pick<LedgerCheckOptions, 'recordId' | 'recordOptions' | 'draftText'>;

/**
 * AISDLC-1744: the `structure` block in the file at `path`. Refused without a draft, because
 * the block's quotes are checked against it.
 */
export function readStructure(what: string, path: string, draft: string | undefined): unknown {
  if (draft === undefined) {
    throw new AnswerRefused(
      `${what}: --structure needs --draft <draft.md>: its quotes are checked against the draft`,
    );
  }
  let structure: unknown;
  try {
    structure = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new AnswerRefused(`${what}: cannot read structure ${path}: ${(e as Error).message}`);
  }
  if (typeof structure !== 'object' || structure === null || Array.isArray(structure)) {
    throw new AnswerRefused(`${what}: structure ${path} is not a JSON object`);
  }
  return structure;
}

/**
 * AISDLC-1452 decision gate: the ledger at `ledgerPath` must pass the
 * AISDLC-1451 checker, or the check throws {@link AnswerRefused}, naming the failing
 * entries and the re-check command. Returns the ledger text to store with the decision.
 */
export function checkPassingLedger(
  what: string,
  ledgerPath: string,
  repoRoot: string,
  record: RecordScope = {},
): string {
  const r = loadAndCheckLedger(ledgerPath, { ...record, repoRoot });
  if (!r.ok || r.text === null) {
    throw new AnswerRefused(
      `${what}: refused, no passing evidence ledger. ${formatEvidenceRefusal(ledgerPath, r.failures)}`,
    );
  }
  return r.text;
}

/** The text of the draft file at `path`, or {@link AnswerRefused}. */
export function readDraft(what: string, path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    throw new AnswerRefused(`${what}: cannot read draft ${path}: ${(e as Error).message}`);
  }
}

/**
 * AISDLC-1664: the ledger text with its draft (and `structure` block, AISDLC-1744) stored in it, so the operator can read what the
 * research covered. Refused unless the draft hashes to the ledger's draftSha256.
 */
export function ledgerWithDraft(
  what: string,
  ledgerText: string,
  draft: string,
  repoRoot: string,
  record: RecordScope = {},
  structure?: unknown,
): string {
  let merged: Record<string, unknown>;
  try {
    merged = {
      ...(JSON.parse(ledgerText) as Record<string, unknown>),
      draft,
      ...(structure !== undefined ? { structure } : {}),
    };
  } catch (e) {
    throw new AnswerRefused(`${what}: the ledger is not valid JSON: ${(e as Error).message}`);
  }
  const text = `${JSON.stringify(merged, null, 2)}\n`;
  const r = checkLedgerText(text, { ...record, repoRoot, draftText: draft });
  if (!r.ok) {
    throw new AnswerRefused(
      `${what}: refused, the draft does not pass with the ledger:\n${formatEvidenceFailures(r.failures)}`,
    );
  }
  return text;
}

export interface ExecResult {
  status: number;
  stdout: string;
  stderr: string;
}

export function realExec(cmd: string, args: string[], cwd: string): ExecResult {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/**
 * AISDLC-1474: run the repository's own prettier (`<repo>/node_modules/.bin/prettier`) with
 * `--write` on the files a command wrote, from the worktree they are in so the repository's
 * config and `.prettierignore` apply. No prettier in the repository: skip silently. A prettier
 * error keeps the file as written and prints a warning naming it; the command goes on.
 * Never pass event files here: their names hash their exact text (AISDLC-719).
 */
export function formatWritten(
  deps: { exec: typeof realExec },
  repo: string,
  wt: string,
  rels: string[],
): void {
  const bin = joinPath(repo, 'node_modules', '.bin', 'prettier');
  if (!existsSync(bin)) return;
  for (const rel of rels) {
    if (!existsSync(joinPath(wt, rel))) continue;
    const r = deps.exec(bin, ['--write', '--ignore-unknown', rel], wt);
    if (r.status !== 0) {
      console.error(
        `warning: prettier could not format ${rel}; keeping it as written: ${(r.stderr || r.stdout).trim()}`,
      );
    }
  }
}

/**
 * Store a ledger as the decision's local copy (not --file: the next answer reads it there),
 * formatted by `repoRoot`'s prettier so it passes format:check (AISDLC-1748).
 */
export function storeLedgerLocally(
  workDir: string,
  decisionId: string,
  text: string,
  repoRoot: string,
): void {
  const rel = decisionLedgerRel(decisionId);
  const dest = joinPath(workDir, rel);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, text);
  formatWritten({ exec: realExec }, repoRoot, workDir, [rel]);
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
