/**
 * The causes an owner can record for a KPI breach episode (RFC-0063 phase 3, AISDLC-1533). A fixed
 * list, so the digest can total them; `other` is the one entry that needs free text.
 */
export const KPI_CAUSES = [
  'ci',
  'review-backlog',
  'rebase-churn',
  'executor-capacity',
  'external-dependency',
  'task-too-large',
  'other',
] as const;
export type KpiCause = (typeof KPI_CAUSES)[number];

export const KPI_CAUSE_LABELS: Record<KpiCause, string> = {
  ci: 'CI red or slow',
  'review-backlog': 'review backlog',
  'rebase-churn': 'rebase churn',
  'executor-capacity': 'executor capacity',
  'external-dependency': 'external dependency',
  'task-too-large': 'task too large',
  other: 'other',
};

export const isKpiCause = (v: unknown): v is KpiCause =>
  typeof v === 'string' && (KPI_CAUSES as readonly string[]).includes(v);

/** Why a cause record is refused, or undefined when it is well formed. */
export function kpiCauseProblem(cause: unknown, text: unknown): string | undefined {
  if (!isKpiCause(cause)) return `cause must be one of ${KPI_CAUSES.join('|')}`;
  if (cause === 'other' && (typeof text !== 'string' || text.trim() === '')) {
    return 'cause other requires text';
  }
  return undefined;
}
