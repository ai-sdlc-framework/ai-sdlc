/**
 * Whether the RFC-0049 judgment layer is really calling its provider (AISDLC-1442), from the
 * judgment log alone. A provider call is a record with `latencyMs > 0`, `cacheHit` false and an
 * outcome reason other than `disabled` or `provider-error`. A config-decided record
 * (`decidedBy: config:*`) is never a provider call, whatever else it carries.
 *
 * @module hierarchy/judgment-liveness
 */

import { readJudgmentLog, type JudgmentLogEntry } from '@ai-sdlc/reference';

/** How far back status reads the log. */
export const JUDGMENT_LIVENESS_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Liveness class of every abstain reason the reference judgment runtime emits (AISDLC-1605).
 * `neutral`: decided without asking the provider by design (or a rejected answer), so it says
 * nothing about reachability. `failing`: counts against the layer after a provider call.
 * `provider-error` is classified per error kind and is listed here as `failing`. A test fails
 * when the reference runtime emits a reason missing from this map, or a catalog `precheck`
 * returns one that is not a designed abstain.
 */
export const ABSTAIN_LIVENESS: Readonly<Record<string, 'neutral' | 'failing'>> = {
  disabled: 'failing',
  'definition-error': 'failing',
  'egress-not-permitted': 'failing',
  'provider-error': 'failing',
  'answer-mismatch': 'neutral',
  'definition-circuit-open': 'neutral',
  'state-too-large': 'neutral',
  'no-question': 'neutral',
  'unsupported-options': 'neutral',
};

/** Abstains the runtime decides itself, one definition at a time, without any provider call. */
const DESIGNED_ABSTAIN = new Set([
  'definition-circuit-open',
  'state-too-large',
  'no-question',
  'unsupported-options',
]);

/** A definition's `precheck` kept the input away from the provider on purpose (AISDLC-1634). */
const EXCLUDED_PREFIX = 'excluded:';

function isDesignedAbstain(reason: string): boolean {
  return reason.startsWith(EXCLUDED_PREFIX) || DESIGNED_ABSTAIN.has(reason);
}

const NOT_A_CALL = new Set(['disabled', 'provider-error', 'answer-mismatch']);

/** Consecutive outage-kind failures (with no success since) that report the layer down. */
export const JUDGMENT_DOWN_CONSECUTIVE_FAILURES = 3;
/** A provider call this recent keeps the layer live whatever failed after it. */
export const JUDGMENT_RECENT_SUCCESS_MS = 10 * 60 * 1000;
/** Error kinds that mean the provider is unreachable; `validation` and others never do. */
const OUTAGE_KINDS = new Set(['auth', 'network', 'timeout', 'overloaded', 'rate-limited']);

export type JudgmentLiveness =
  | { state: 'live'; lastCallAt: string }
  | { state: 'down'; since: string | null; reason: string }
  /** No provider call in the window, only designed abstains: not an outage (AISDLC-1605). */
  | { state: 'idle'; since: string; reason: string };

function decidedByConfig(e: JudgmentLogEntry): boolean {
  const outcome = e.outcome as { decision?: unknown } | null;
  const decision = outcome?.decision;
  if (typeof decision !== 'object' || decision === null) return false;
  const by = (decision as { decidedBy?: unknown }).decidedBy;
  return typeof by === 'string' && by.startsWith('config:');
}

function outcomeReason(e: JudgmentLogEntry): string | undefined {
  const reason = (e.outcome as { reason?: unknown } | null)?.reason;
  return typeof reason === 'string' ? reason : undefined;
}

/** True when the record is a real provider call. */
export function isProviderCall(e: JudgmentLogEntry): boolean {
  if (decidedByConfig(e)) return false;
  if (e.cacheHit) return false;
  if (e.latencyMs === null || !(e.latencyMs > 0)) return false;
  const reason = outcomeReason(e);
  return reason === undefined || !(NOT_A_CALL.has(reason) || isDesignedAbstain(reason));
}

/** Kind of a `provider-error` record; old lines without `errorKind` count as an outage kind. */
function providerErrorKind(e: JudgmentLogEntry): string | undefined {
  if (outcomeReason(e) !== 'provider-error') return undefined;
  return e.errorKind ?? 'unknown';
}

/** A record that says nothing about provider reachability. */
function isNeutral(e: JudgmentLogEntry): boolean {
  if (decidedByConfig(e) || e.cacheHit) return true;
  const reason = outcomeReason(e);
  if (reason !== undefined) {
    if (isDesignedAbstain(reason) || ABSTAIN_LIVENESS[reason] === 'neutral') return true;
  }
  const kind = providerErrorKind(e);
  return kind !== undefined && kind !== 'unknown' && !OUTAGE_KINDS.has(kind);
}

function whyNotLive(e: JudgmentLogEntry): string {
  if (decidedByConfig(e)) return 'config decisions only';
  if (e.cacheHit) return 'cache hits only';
  const kind = providerErrorKind(e);
  if (kind !== undefined && kind !== 'unknown') return `provider-error: ${kind}`;
  return outcomeReason(e) ?? 'no provider call';
}

/**
 * Live when a provider call exists and every later record is config-decided or a cache hit.
 * Otherwise down since the first later record that is neither, with the newest such record's
 * reason. With no provider call: down since the first non-config record (the first record when
 * all are config-decided), reason from the newest non-config record. Never throws.
 */
export function judgmentLiveness(artifactsDir: string, now: Date): JudgmentLiveness {
  let entries: JudgmentLogEntry[];
  try {
    entries = readJudgmentLog(artifactsDir, {
      since: new Date(now.getTime() - JUDGMENT_LIVENESS_WINDOW_MS),
    }).entries;
  } catch {
    entries = [];
  }
  entries = [...entries].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  if (entries.length === 0) return { state: 'down', since: null, reason: 'no judgment records' };
  let lastCall = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (isProviderCall(entries[i]!)) {
      lastCall = i;
      break;
    }
  }
  if (lastCall >= 0) {
    // After a provider call a cache hit is no evidence against the provider (AISDLC-1553).
    const lastCallAt = entries[lastCall]!.ts;
    const failing = entries.slice(lastCall + 1).filter((e) => !isNeutral(e));
    if (failing.length === 0) return { state: 'live', lastCallAt };
    const outage = failing.filter((e) => providerErrorKind(e) !== undefined);
    if (outage.length === failing.length) {
      // Only provider failures follow the last success: a rejected request or a short run of
      // failures is not an outage, so down needs N of them and no recent success (AISDLC-1597).
      const recent = now.getTime() - Date.parse(lastCallAt) <= JUDGMENT_RECENT_SUCCESS_MS;
      if (recent || failing.length < JUDGMENT_DOWN_CONSECUTIVE_FAILURES) {
        return { state: 'live', lastCallAt };
      }
      const kind = providerErrorKind(failing.at(-1)!)!;
      return {
        state: 'down',
        since: failing[0]!.ts,
        reason: `${kind} (${failing.length} consecutive, last success ${lastCallAt.replace(/\.\d+Z$/, 'Z')})`,
      };
    }
    return { state: 'down', since: failing[0]!.ts, reason: whyNotLive(failing.at(-1)!) };
  }
  const nonConfig = entries.filter((e) => !decidedByConfig(e));
  if (nonConfig.length > 0 && nonConfig.every((e) => isDesignedAbstain(outcomeReason(e) ?? ''))) {
    return { state: 'idle', since: nonConfig[0]!.ts, reason: outcomeReason(nonConfig.at(-1)!)! };
  }
  return {
    state: 'down',
    since: (nonConfig[0] ?? entries[0]!).ts,
    reason: whyNotLive(nonConfig.at(-1) ?? entries[entries.length - 1]!),
  };
}

function age(fromIso: string, nowMs: number): string {
  const ms = nowMs - Date.parse(fromIso);
  if (!Number.isFinite(ms) || ms < 0) return '?';
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h}h${min % 60}m ago` : `${Math.floor(h / 24)}d ago`;
}

/** The `judgment:` line of `cli-hierarchy status`. */
export function formatJudgmentLiveness(j: JudgmentLiveness, nowMs: number): string {
  if (j.state === 'live') return `judgment: live (last provider call ${age(j.lastCallAt, nowMs)})`;
  if (j.state === 'idle') return `judgment: idle since ${j.since} (not calling: ${j.reason})`;
  return `judgment: DOWN since ${j.since ?? 'unknown'} (${j.reason})`;
}
