/**
 * AISDLC-1576 — who may reverse or supersede an answered decision.
 *
 * An answer is not final: a later answer by the same or a higher authority replaces it, and a
 * decision answered by the planner can be superseded by one the operator answered. Authority
 * order: operator above planner above every other role.
 */

import type { Decision } from './decision-record.js';

export type AnswerAuthority = 0 | 1 | 2;

/**
 * Authority of the identity recorded in an answer's `by`. `operator`, `operator:<login>`,
 * `operator (<login>)` and an email address are the operator; a name containing `planner` is
 * the planner; every other role (sessions, dispatch, framework, auto-expiry, unknown) is lowest.
 */
export function answerAuthority(by: string | null | undefined): AnswerAuthority {
  const who = (by ?? '').trim().toLowerCase();
  if (who === '') return 0;
  if (who === 'operator' || /^operator[\s:(]/.test(who)) return 2;
  if (who.includes('planner')) return 1;
  if (/^[^\s@]+@[^\s@]+$/.test(who)) return 2;
  return 0;
}

/**
 * Authority the calling process can prove (DEC-0039: authority comes from the repository, not a
 * free-text `--by`). A caller that is not a running roster session is the operator at a terminal;
 * the planner session is the planner; every other session, and an identity that cannot be
 * resolved, is lowest.
 */
export function verifiedAuthority(lookup: {
  caller: { name: string; role: string } | null;
  error?: string;
}): AnswerAuthority {
  if (lookup.error !== undefined) return 0;
  if (lookup.caller === null) return 2;
  return lookup.caller.role === 'planner' ? 1 : 0;
}

/** Refusal text when a claimed `by` outranks the verified caller, or null. */
export function claimedAuthorityRefusal(
  by: string | null | undefined,
  verified: AnswerAuthority,
): string | null {
  const claimed = answerAuthority(by);
  if (claimed <= verified) return null;
  return (
    `--by ${by ?? ''} claims ${AUTHORITY_NAME[claimed]} authority but the calling session is verified as ` +
    `${AUTHORITY_NAME[verified]} only (${AUTHORITY_RULE}); an operator answer is recorded from a terminal outside the session roster`
  );
}

const AUTHORITY_NAME = ['other role', 'planner', 'operator'] as const;

/**
 * AISDLC-1612: `, recorded by <scribe>` when the process that wrote an answer differs from the
 * principal in `by`; empty when they match or the record predates `recordedBy`.
 */
export function scribeSuffix(
  by: string | null | undefined,
  recordedBy: string | null | undefined,
): string {
  if (!recordedBy || recordedBy === by) return '';
  return `, recorded by ${recordedBy}`;
}

/** The rule, in one line, for a refusal message. */
export const AUTHORITY_RULE = 'authority order: operator above planner above every other role';

interface AnswerRef {
  optionId: string | null | undefined;
  by: string | null | undefined;
}

/**
 * Refusal text for a new answer over the current one, or null when it may be recorded:
 * refused when the answerer has less authority than the current answerer, and when the option
 * and the answerer both equal the current answer (a double write).
 */
export function answerReplacementRefusal(
  decisionId: string,
  current: AnswerRef,
  next: AnswerRef,
): string | null {
  const have = answerAuthority(current.by);
  const want = answerAuthority(next.by);
  if (want < have) {
    return (
      `${decisionId} is answered by ${current.by ?? 'unknown'} (${AUTHORITY_NAME[have]}); an answer by ` +
      `${next.by ?? 'unknown'} (${AUTHORITY_NAME[want]}) has less authority and cannot replace it (${AUTHORITY_RULE})`
    );
  }
  if (current.optionId === next.optionId && (current.by ?? null) === (next.by ?? null)) {
    return `duplicate (decisionId, type) pair ${decisionId} operator-answered (${String(next.optionId)} by ${next.by ?? 'unknown'} is already the current answer)`;
  }
  return null;
}

/**
 * Refusal text for superseding `target` by `by`, or null when allowed. The closed lifecycles
 * stay refused. An answered target may be superseded only by a decision that is answered and
 * whose answerer has at least the authority of the target's answerer; the unattributed
 * fallback answer (AISDLC-1405) and an imported historical answer (AISDLC-1491) stay
 * supersedable by any decision.
 */
export function supersedeRefusal(
  target: Decision,
  by: Decision | null,
  isBareFallback: (d: Decision) => boolean,
): string | null {
  const lc = target.status.lifecycle;
  const id = target.metadata.id;
  if (lc === 'archived' || lc === 'superseded' || lc === 'withdrawn') {
    return `${id} is already ${lc} — refusing to supersede.`;
  }
  if (lc !== 'answered') return null;
  if (isBareFallback(target) || target.metadata.source === 'historical-import') return null;
  if (by === null || by.status.lifecycle !== 'answered') {
    return `${id} is already answered — refusing to supersede: ${by?.metadata.id ?? 'the superseding decision'} must be answered first`;
  }
  const have = answerAuthority(target.status.answeredBy);
  const want = answerAuthority(by.status.answeredBy);
  if (want < have) {
    return (
      `${id} is already answered by ${target.status.answeredBy ?? 'unknown'} (${AUTHORITY_NAME[have]}); ` +
      `${by.metadata.id} was answered by ${by.status.answeredBy ?? 'unknown'} (${AUTHORITY_NAME[want]}), which has less authority — refusing to supersede (${AUTHORITY_RULE})`
    );
  }
  return null;
}
