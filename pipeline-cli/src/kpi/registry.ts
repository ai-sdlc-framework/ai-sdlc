/**
 * Flow KPI registry (RFC-0063, AISDLC-1531): the v1 KPIs with id, definition, direction and
 * default owner. Every KPI not owned by the planner is owned by operator-dispatch. PRs landed
 * per day is reported by `cli-kpi status` and is deliberately not listed here: it cannot breach
 * (OQ-6).
 */

export type KpiDirection = 'lower-is-better' | 'higher-is-better';
export type KpiOwner = 'operator-dispatch' | 'planner';
export type KpiId =
  | 'time-to-land'
  | 'open-task-prs'
  | 'landing-ratio'
  | 'rework-rounds'
  | 'time-blocked'
  | 'closed-unmerged';

export interface KpiDefinition {
  id: KpiId;
  definition: string;
  window: string;
  direction: KpiDirection;
  defaultOwner: KpiOwner;
}

export const KPI_REGISTRY: readonly KpiDefinition[] = [
  {
    id: 'time-to-land',
    definition: 'Task PR opened to merged, p50 and p90',
    window: 'rolling 7 days',
    direction: 'lower-is-better',
    defaultOwner: 'operator-dispatch',
  },
  {
    id: 'open-task-prs',
    definition: 'Open unmerged task PRs now, and the age of the oldest',
    window: 'now',
    direction: 'lower-is-better',
    defaultOwner: 'operator-dispatch',
  },
  {
    id: 'landing-ratio',
    definition: 'Task PRs landed / opened per day',
    window: 'rolling 3 days',
    direction: 'higher-is-better',
    defaultOwner: 'operator-dispatch',
  },
  {
    id: 'rework-rounds',
    definition: 'Force-pushes (head changes) per landed task PR, p90',
    window: 'rolling 7 days',
    direction: 'lower-is-better',
    defaultOwner: 'operator-dispatch',
  },
  {
    id: 'time-blocked',
    definition: 'Time per state: DIRTY, BEHIND, waiting on CI, waiting on review',
    window: 'rolling 7 days',
    direction: 'lower-is-better',
    defaultOwner: 'operator-dispatch',
  },
  {
    id: 'closed-unmerged',
    definition: 'Task PRs closed without merge',
    window: 'rolling 7 days',
    direction: 'lower-is-better',
    defaultOwner: 'planner',
  },
];
