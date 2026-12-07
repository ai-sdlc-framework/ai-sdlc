/**
 * AISDLC-1509: two checks an executor escalation passes before it is recorded.
 *
 * 1. Target precheck: an escalation that asks for a PR state (`--pr <n> --expect
 *    label:<name>|merged|closed`) is dropped when that state already holds.
 * 2. Routing: only a class-(c) scope (legal, money, credentials, operator identity,
 *    dependency limit; DEC-0039) reaches the operator. Everything else goes to the
 *    planner (`design`), which resolves class (a)/(b) (DEC-0468).
 */

import type { CommandRunner } from '../hierarchy/types.js';
import type { EscalationRoute } from './decision-record.js';

/** Scope prefixes that only the operator can answer. */
export const CLASS_C_SCOPE_PREFIXES = [
  'dependency-limit',
  'legal',
  'money',
  'credentials',
  'operator',
] as const;

/** True when `scope` names a class-(c) subject (`legal`, `legal:<x>`, `dependency-limit:npm`). */
export function isClassCScope(scope: string): boolean {
  const s = scope.trim().toLowerCase();
  return CLASS_C_SCOPE_PREFIXES.some((p) => s === p || s.startsWith(`${p}:`));
}

/** The route an escalation takes when the caller gave none. */
export function defaultRouteForScope(scope: string): EscalationRoute {
  return isClassCScope(scope) ? 'operator' : 'design';
}

export type EscalationExpectation =
  { kind: 'label'; name: string } | { kind: 'merged' } | { kind: 'closed' };

/** Parse `label:<name>`, `merged` or `closed`; throws on anything else. */
export function parseExpectation(raw: string): EscalationExpectation {
  const v = raw.trim();
  if (v === 'merged') return { kind: 'merged' };
  if (v === 'closed') return { kind: 'closed' };
  if (v.startsWith('label:') && v.slice(6).trim())
    return { kind: 'label', name: v.slice(6).trim() };
  throw new Error(`--expect must be label:<name>, merged or closed (got: ${raw})`);
}

export interface PrecheckResult {
  /** True when the requested state already holds, so nothing should be recorded. */
  alreadyHolds: boolean;
  /** One line describing what was observed. */
  observed: string;
}

/** Read the PR with `gh` and compare it with the expectation. An unreadable PR never blocks an escalation. */
export function precheckPrState(
  run: CommandRunner,
  pr: number,
  expect: EscalationExpectation,
  cwd?: string,
): PrecheckResult {
  const res = run('gh', ['pr', 'view', String(pr), '--json', 'labels,state,mergedAt'], {
    ...(cwd ? { cwd } : {}),
    timeoutMs: 30_000,
  });
  if (res.status !== 0) {
    return { alreadyHolds: false, observed: `PR #${pr} state could not be read` };
  }
  let data: { labels?: Array<{ name?: string }>; state?: string; mergedAt?: string | null };
  try {
    data = JSON.parse(res.stdout) as typeof data;
  } catch {
    return { alreadyHolds: false, observed: `PR #${pr} state could not be parsed` };
  }
  const labels = (data.labels ?? []).map((l) => l.name ?? '');
  const merged = data.state === 'MERGED' || Boolean(data.mergedAt);
  const closed = merged || data.state === 'CLOSED';
  const observed = `PR #${pr} is ${merged ? 'merged' : closed ? 'closed' : 'open'}; labels: ${labels.length ? labels.join(', ') : '(none)'}`;
  if (expect.kind === 'label') return { alreadyHolds: labels.includes(expect.name), observed };
  if (expect.kind === 'merged') return { alreadyHolds: merged, observed };
  return { alreadyHolds: closed, observed };
}
