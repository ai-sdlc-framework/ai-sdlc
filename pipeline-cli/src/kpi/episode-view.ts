/**
 * Read model of KPI breach episodes (RFC-0063 phase 3, AISDLC-1533): what the operator digest and
 * `cli-hierarchy status` show. An episode is a decision with scope `kpi:<name>`; the owner's cause
 * and mitigations are its `kpi-acknowledged` events. Nothing here writes.
 */
import type {
  Decision,
  DecisionEvent,
  KpiAcknowledgedEvent,
} from '../decisions/decision-record.js';
import { isClosedLifecycle } from '../decisions/projection.js';
import { KPI_CAUSE_LABELS, isKpiCause } from './causes.js';

export const KPI_SCOPE = 'kpi:';
/** The tick's timers, per checkout, in the board directory. */
export const BREACH_STATE_FILENAME = 'kpi-breach.json';

const CLOSING_EVENTS: readonly DecisionEvent['type'][] = [
  'operator-answered',
  'overridden',
  'auto-expired',
  'superseded',
  'decision-withdrawn',
];

export interface EpisodeView {
  id: string;
  kpi: string;
  owner: string;
  openedAt: string;
  /** Set when the episode is closed. */
  closedAt?: string;
  state: 'open' | 'closed';
  /** Whether the tick closed it because the KPI recovered. */
  recovered: boolean;
  /** Whether it opened as a reopen of an earlier episode. */
  reopen: boolean;
  cause?: string;
  causeText?: string;
  mitigations: string[];
  acknowledgedAt?: string;
  timeToAcknowledgeMs?: number;
  /** Open to close; only for an episode that recovered. */
  timeToRecoverMs?: number;
}

export const isEpisode = (d: Decision): boolean => d.metadata.scope.startsWith(KPI_SCOPE);

/** The first acknowledgement of the episode, or undefined while it has none. */
export function firstAcknowledgement(d: Decision): KpiAcknowledgedEvent | undefined {
  return d.decisionLog.find((e): e is KpiAcknowledgedEvent => e.type === 'kpi-acknowledged');
}

export const isAcknowledged = (d: Decision): boolean => firstAcknowledgement(d) !== undefined;

const ownerOf = (d: Decision): string =>
  /\bowner ([a-z-]+);/.exec(d.spec.body ?? '')?.[1] ?? 'unknown';

/** Start of the reason the tick gives when it closes a recovered episode. */
export const recoveryReasonPrefix = (kpi: string): string => `KPI ${kpi} recovered at `;

/**
 * Whether the tick closed the episode because the KPI recovered: a withdrawal by the tick, or
 * (records written before AISDLC-1654) its `recovered` answer.
 */
export function isTickRecovery(d: Decision): boolean {
  const { lifecycle, answeredOptionId, answeredBy } = d.status;
  if (lifecycle === 'answered') {
    return answeredOptionId === 'recovered' && answeredBy === 'operator-dispatch';
  }
  if (lifecycle !== 'withdrawn') return false;
  const prefix = recoveryReasonPrefix(d.metadata.scope.slice(KPI_SCOPE.length));
  return d.decisionLog.some(
    (e) =>
      e.type === 'decision-withdrawn' &&
      e.by === 'operator-dispatch' &&
      e.reason.startsWith(prefix),
  );
}

export function episodeView(d: Decision): EpisodeView {
  const closed = isClosedLifecycle(d.status.lifecycle);
  const closedAt = closed
    ? (d.decisionLog.find((e) => CLOSING_EVENTS.includes(e.type))?.ts ?? d.metadata.updated)
    : undefined;
  const recovered = isTickRecovery(d);
  const ack = firstAcknowledgement(d);
  const opened = Date.parse(d.metadata.created);
  return {
    id: d.metadata.id,
    kpi: d.metadata.scope.slice(KPI_SCOPE.length),
    owner: ownerOf(d),
    openedAt: d.metadata.created,
    ...(closedAt ? { closedAt } : {}),
    state: closed ? 'closed' : 'open',
    recovered,
    reopen: d.spec.contextRef !== undefined,
    ...(ack ? { cause: ack.cause } : {}),
    ...(ack?.causeText ? { causeText: ack.causeText } : {}),
    mitigations: d.decisionLog
      .filter((e): e is KpiAcknowledgedEvent => e.type === 'kpi-acknowledged')
      .flatMap((e) => e.mitigations),
    ...(ack ? { acknowledgedAt: ack.ts, timeToAcknowledgeMs: Date.parse(ack.ts) - opened } : {}),
    ...(recovered && closedAt ? { timeToRecoverMs: Date.parse(closedAt) - opened } : {}),
  };
}

export function episodeViews(decisions: readonly Decision[]): EpisodeView[] {
  return decisions
    .filter(isEpisode)
    .map(episodeView)
    .sort((a, b) => a.openedAt.localeCompare(b.openedAt) || a.id.localeCompare(b.id));
}

export interface OwnerTotals {
  owner: string;
  opened: number;
  /** Absent when no episode of the owner was acknowledged. */
  medianTimeToAcknowledgeMs?: number;
  /** Absent when no episode of the owner recovered. */
  medianTimeToRecoverMs?: number;
  reopens: number;
}

export function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function ownerTotals(views: readonly EpisodeView[]): OwnerTotals[] {
  const owners = [...new Set(views.map((v) => v.owner))].sort();
  return owners.map((owner) => {
    const mine = views.filter((v) => v.owner === owner);
    const ack = median(mine.flatMap((v) => v.timeToAcknowledgeMs ?? []));
    const recover = median(mine.flatMap((v) => v.timeToRecoverMs ?? []));
    return {
      owner,
      opened: mine.length,
      ...(ack !== undefined ? { medianTimeToAcknowledgeMs: ack } : {}),
      ...(recover !== undefined ? { medianTimeToRecoverMs: recover } : {}),
      reopens: mine.filter((v) => v.reopen).length,
    };
  });
}

/** `1h 30m`, `45m` or `2d 3h`; `none` for an absent value. */
export function formatSpan(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return 'none';
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

export function causeLabel(v: EpisodeView): string {
  if (!v.cause) return 'not acknowledged';
  const label = isKpiCause(v.cause) ? KPI_CAUSE_LABELS[v.cause] : v.cause;
  return v.causeText ? `${label}: ${v.causeText}` : label;
}
