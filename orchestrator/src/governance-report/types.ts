/**
 * The `GovernanceReport` resource (RFC-0033 section 5.1).
 * Mirrors `spec/schemas/governance-report.v1.schema.json`.
 */

export const NO_DATA = 'no data';
export type NoData = typeof NO_DATA;
export type Figure<T> = T | NoData;

export const REPORT_SECTIONS = ['quality', 'cost', 'rd'] as const;
export type ReportSection = (typeof REPORT_SECTIONS)[number];

export type PeriodKind = 'weekly' | 'sprint' | 'quarterly' | 'annual';

export type SourceName =
  | 'dor-calibration'
  | 'review-ledger'
  | 'review-overrides'
  | 'usage-ledger'
  | 'usage-snapshots'
  | 'decision-log';

export interface SourceRow {
  name: SourceName;
  /** Time of the newest record before the period end, or null when there is none. */
  newestRecordAt: string | null;
  /** Records dated before the period end. */
  recordCount: number;
  state: 'present' | 'empty' | 'missing';
  /** Hash of those records, so a changed input changes `contentHash`. */
  digest: string;
}

export interface GateFailure {
  gate: number;
  count: number;
  /** The fixed name of the gate. Free text from a verdict is never copied. */
  pattern: string;
}

export interface QualitySection {
  dorPassRate: Figure<number>;
  /** Number of evaluations it took, to number of items that took that many. */
  dorRoundsToReady: Figure<Record<string, number>>;
  dorCommonFailures: Figure<GateFailure[]>;
  reviewerOverrideRate: Figure<number>;
  postShipDefectsAttributed: Figure<number>;
}

export interface CostSection {
  subscriptionUtilization: Figure<number>;
  spilloverSpend: Figure<number>;
  meanERCostEffortAtAdmission: Figure<number>;
  tierRecommendation: Figure<string>;
}

/** Which decision records the research section lists (DEC-0736). Printed in the report. */
export const RESEARCH_RULE =
  'Listed: decision records opened from an RFC open question (source rfc-open-question) ' +
  'that are answered, not withdrawn or superseded, and have an evidence ledger in ' +
  '.ai-sdlc/decisions/evidence/. The date of the first answer decides the period.';

export interface DecisionRecordEntry {
  id: string;
  openedAt: string;
  /** Time of the first answer. */
  answeredAt: string;
  /** The `summary` field of the record, as recorded. */
  quote: string;
}

/** Every field a signal cluster entry may carry (DEC-0613). There is no override. */
export const SIGNAL_CLUSTER_FIELDS = ['clusterId', 'signalCount'] as const;

export interface SignalCluster {
  clusterId: string;
  signalCount: number;
}

export interface ResearchSection {
  rule: string;
  /** Records first answered in the period that the rule does not list. */
  leftOutCount: Figure<number>;
  decisionRecords: Figure<DecisionRecordEntry[]>;
  signalClusters: Figure<SignalCluster[]>;
}

export interface GovernanceReport {
  apiVersion: 'ai-sdlc.io/v1alpha1';
  kind: 'GovernanceReport';
  metadata: { name: string };
  spec: {
    project: string;
    formatVersion: 'v1';
    period: 'P1W' | 'P2W' | 'P3M' | 'P1Y';
    startedAt: string;
    /** Exclusive. */
    endedAt: string;
    format: 'structured-json+markdown';
    sections: ReportSection[];
    shardScope: 'all-shards';
  };
  quality?: QualitySection;
  cost?: CostSection;
  rd?: ResearchSection;
  status: {
    generatedAt: string;
    contentHash: string;
    sources: SourceRow[];
    outputPath: string;
  };
}
