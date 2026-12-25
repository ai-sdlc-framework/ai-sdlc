import type { ViewApi } from '../service.js';

/**
 * The notices (RFC-0066 section 3, AISDLC-1568): what waits for a person in one project. The Waiting
 * home lists them and the project list counts them from this one read, so the two cannot disagree.
 * The app sends no operating-system notice; a notice is a row in the app.
 */
export type WaitingKind = 'warning' | 'decision' | 'escalation' | 'failed' | 'held-pr' | 'held';

/** One thing that waits for a person. */
export interface WaitingItem {
  key: string;
  project: string;
  kind: WaitingKind;
  id: string;
  title: string;
  /** When it began waiting, if the service says. */
  since?: string;
}

const LIMIT = 200;

type Call = ViewApi['call'];
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (typeof v === 'object' && v !== null ? (v as Rec) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** When a decision was opened; the record keeps it in one of a few places. */
function openedAt(d: { metadata?: unknown; spec?: unknown; status?: unknown }): string | undefined {
  const m = rec(d.metadata);
  const s = rec(d.status);
  return (
    str(m.createdAt) ?? str(m.creationTimestamp) ?? str(s.openedAt) ?? str(rec(d.spec).createdAt)
  );
}

/** One part of a project's list; a part that fails leaves the others in place. */
const safely = async (part: () => Promise<WaitingItem[]>): Promise<WaitingItem[]> =>
  part().catch(() => []);

/**
 * The open warnings about this computer (AISDLC-1739); they belong to no project. The call names one
 * because every call of the app does; the service answers for the machine.
 */
export async function readHostWarnings(call: Call, project: string): Promise<WaitingItem[]> {
  return safely(async () => {
    const r = await call('resources.warnings', {}, project);
    return r.warnings.map((w) => ({
      key: `warning/${w.id}`,
      project: 'this computer',
      kind: 'warning' as const,
      id: w.id,
      title: w.text,
      since: w.since,
    }));
  });
}

/** The id a held PR carries in the Tasks view: `pr-<number>`. */
export const heldPrFocusId = (pr: number): string => `pr-${pr}`;

/**
 * Open decisions at the operator tier (a decision with no tier is the person's too), failed items,
 * escalations with no answer, held PRs and held items, of one project.
 */
export async function readProjectNotices(call: Call, project: string): Promise<WaitingItem[]> {
  const decisions = safely(async () => {
    const r = await call('decisions.list', { limit: LIMIT }, project);
    return r.items
      .filter((d) => d.status.lifecycle === 'open')
      .filter((d) => {
        const tier = rec(d.status).escalationTier;
        return tier === undefined || tier === 'operator';
      })
      .map((d) => ({
        key: `${project}/decision/${d.metadata.id}`,
        project,
        kind: 'decision' as const,
        id: d.metadata.id,
        title: str(rec(d.spec).summary) ?? '(no summary)',
        since: openedAt(d),
      }));
  });
  const escalations = safely(async () => {
    const r = await call('hierarchy.escalations', { limit: LIMIT }, project);
    return r.items.map((e) => ({
      key: `${project}/escalation/${e.taskId}`,
      project,
      kind: 'escalation' as const,
      id: e.taskId,
      title: e.message ?? 'escalated',
      since: e.createdAt,
    }));
  });
  const failed = safely(async () => {
    const r = await call('hierarchy.boardItems', { state: 'failed', limit: LIMIT }, project);
    return r.items.map((i) => ({
      key: `${project}/failed/${i.taskId}`,
      project,
      kind: 'failed' as const,
      id: i.taskId,
      title: i.title ?? i.outcome ?? 'failed',
      since: i.completedAt,
    }));
  });
  const heldPrs = safely(async () => {
    const r = await call('hierarchy.heldPrs', { limit: LIMIT }, project);
    return r.items
      .filter((h) => h.state === 'open' || h.state === 'unknown')
      .map((h) => ({
        key: `${project}/held-pr/${h.pr}`,
        project,
        kind: 'held-pr' as const,
        id: `PR #${h.pr}`,
        title: `held until ${h.holdUntil}`,
        since: h.updatedAt,
      }));
  });
  const held = safely(async () => {
    const r = await call('hierarchy.boardItems', { state: 'queued', limit: LIMIT }, project);
    return r.items
      .filter((i) => i.held)
      .map((i) => ({
        key: `${project}/held/${i.taskId}`,
        project,
        kind: 'held' as const,
        id: i.taskId,
        title: i.title ?? i.heldReason ?? 'held',
      }));
  });
  return (await Promise.all([decisions, escalations, failed, heldPrs, held])).flat();
}
