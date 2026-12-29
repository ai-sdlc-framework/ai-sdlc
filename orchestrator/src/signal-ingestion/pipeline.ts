/**
 * RFC-0030 — the pipeline stages called in order (AISDLC-1858).
 *
 * fetch → residency → classify → cluster → flooding and quarantine → SA
 * resonance → significance → D1 → manual-share metric, over the manual
 * adapter and the files in `.ai-sdlc/state/signals/`.
 *
 * @module signal-ingestion/pipeline
 */

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import type { DesignIntentDocument } from '@ai-sdlc/reference';
import { now as clockNow } from '../clock.js';
import { loadCompliancePosture } from '../compliance/loader.js';
import { loadConfig as loadResourceConfig } from '../config.js';
import { compileDid } from '../sa-scoring/did-compiler.js';
import { ManualSignalSourceAdapter, utcDateKey } from './adapters/manual.js';
import { classifySignals } from './classifier.js';
import { clusterSignalsWithResidency } from './clustering.js';
import { loadSignalIngestionConfig, type SignalIngestionConfig } from './config.js';
import { aggregateD1FromClusters } from './d1.js';
import { computeManualShareMetric } from './manual-share-metric.js';
import { clusterRequiresSegregation, makeStoredSignalRecord } from './residency.js';
import { computeClusterSaResonance } from './sa-resonance.js';
import {
  assessClusterSignificance,
  detectFlooding,
  filterSignalsByResidency,
  unquarantineFlooded,
  type PerSourceBaseline,
  type ResidencyRegimeDeclaration,
  type SaResonanceBucket,
  type Tier2SignificanceState,
} from './significance.js';
import {
  appendSignalRecord,
  FileQuarantineStore,
  readSignalRecords,
  recordToSignal,
  withSignalStoreLock,
  writeSignalReport,
} from './store.js';
import type { CustomerTier, RawSignal } from './types.js';

export const SIGNAL_INGESTION_FLAG = 'AI_SDLC_SIGNAL_INGESTION';
const TRUTHY = new Set(['1', 'true', 'yes', 'on']);
const DAY_MS = 86_400_000;

export interface SignalPipelineContext {
  /** Path of the `.ai-sdlc` directory. */
  configDir: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

interface Resolved {
  configDir: string;
  projectRoot: string;
  config: SignalIngestionConfig;
  now: Date;
}

/** A pipeline finding the caller forwards to the Decision Catalog. */
export interface PipelineDecision {
  decision: string;
  /** Stable subject; the catalog keeps one record per decision and subject. */
  subject: string;
  /** Carries no signal text and no operator identity: the catalog is committed. */
  message: string;
}

export type PipelineDisabled = { status: 'disabled'; reason: string };

function resolveContext(ctx: SignalPipelineContext): Resolved | PipelineDisabled {
  const configDir = resolve(ctx.configDir);
  const config = loadSignalIngestionConfig({
    configPath: join(configDir, 'signal-ingestion.yaml'),
  });
  if (!config.enabled) {
    return { status: 'disabled', reason: 'spec.enabled is false in signal-ingestion.yaml' };
  }
  const flag = (ctx.env ?? process.env)[SIGNAL_INGESTION_FLAG];
  if (!TRUTHY.has((flag ?? '').trim().toLowerCase())) {
    return { status: 'disabled', reason: `${SIGNAL_INGESTION_FLAG} is not set` };
  }
  return { configDir, projectRoot: dirname(configDir), config, now: ctx.now ?? clockNow() };
}

// ── add ─────────────────────────────────────────────────────────────────────

export interface AddSignalInput {
  text: string;
  attestedBy?: string;
  evidenceUrl?: string;
  customerId?: string;
  customerTier?: CustomerTier;
  region?: string;
  /** When the demand was observed. Defaults to now. */
  observedAt?: Date;
}

export type AddSignalResult =
  PipelineDisabled | { status: 'added'; sourceId: string; attestedBy: string; attestedAt: Date };

function gitCommitter(projectRoot: string): { email?: string; at?: Date } {
  try {
    const ident = execFileSync('git', ['var', 'GIT_COMMITTER_IDENT'], {
      cwd: projectRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const match = /<([^>]*)> (\d+) [+-]\d{4}$/.exec(ident);
    if (!match) return {};
    return { email: match[1], at: new Date(Number(match[2]) * 1000) };
  } catch {
    return {};
  }
}

/** Throws `ManualSignalIncomplete` or `ManualSignalRateLimitExceeded`. */
export async function addManualSignal(
  ctx: SignalPipelineContext,
  input: AddSignalInput,
): Promise<AddSignalResult> {
  const run = resolveContext(ctx);
  if ('status' in run) return run;
  const { projectRoot, config, now } = run;
  if (input.text.trim() === '') throw new Error('signal text is empty');
  if (input.evidenceUrl && !config.manualEntry.evidenceUrlOptional) {
    throw new Error('evidenceUrl is not accepted: manualEntry.evidenceUrlOptional is false');
  }
  const committer = gitCommitter(projectRoot);
  const attestedBy = input.attestedBy ?? committer.email ?? '';

  return withSignalStoreLock(projectRoot, () => {
    const adapter = new ManualSignalSourceAdapter({
      dailyCapPerOperator: config.manualEntry.dailyCapPerOperator,
    });
    // The cap counts today's entries of earlier processes too.
    for (const record of readSignalRecords(projectRoot)) {
      const entered = new Date(record.ingestedAtIso);
      if (record.attestedBy !== attestedBy || utcDateKey(entered) !== utcDateKey(now)) continue;
      adapter.addSignal(recordToSignal(record), entered);
    }
    const signal = adapter.addSignal(
      {
        sourceId: `manual-${randomUUID()}`,
        sourceTimestamp: input.observedAt ?? now,
        payload: input.text,
        customerId: input.customerId,
        customerTier: input.customerTier,
        region: input.region,
        evidenceUrl: input.evidenceUrl,
        attestedBy,
        attestedAt: committer.at ?? now,
        metadata: { adapterName: adapter.name, adapterTier: adapter.defaultTier },
      },
      now,
    );
    appendSignalRecord(projectRoot, {
      ...makeStoredSignalRecord(signal, { ingestedAt: now }),
      ...(signal.evidenceUrl !== undefined && { evidenceUrl: signal.evidenceUrl }),
    });
    return {
      status: 'added' as const,
      sourceId: signal.sourceId,
      attestedBy,
      attestedAt: signal.attestedAt!,
    };
  });
}

// ── run ─────────────────────────────────────────────────────────────────────

export interface ClusterReport {
  clusterId: string;
  signalIds: string[];
  quarantinedSignalIds: string[];
  saResonance?: number;
  saBucket: SaResonanceBucket;
  significance: Tier2SignificanceState;
  eligibleForD1: boolean;
  d1Raw: number;
  d1: number;
}

export interface PipelineReport {
  generatedAt: string;
  didName?: string;
  signalCount: number;
  clusters: ClusterReport[];
  quarantine: Array<{ decisionId: string; signalCount: number; expiresAt: string }>;
  decisions: PipelineDecision[];
  warnings: string[];
}

export type RunResult =
  PipelineDisabled | { status: 'completed'; report: PipelineReport; reportPath: string };

function selectDid(configDir: string, name?: string): DesignIntentDocument | undefined {
  const dids = loadResourceConfig(configDir).designIntentDocuments ?? [];
  const names = dids.map((d) => d.metadata.name).join(', ');
  if (name !== undefined) {
    const found = dids.find((d) => d.metadata.name === name);
    if (!found) throw new Error(`no DesignIntentDocument named '${name}' (loaded: ${names})`);
    return found;
  }
  if (dids.length > 1) throw new Error(`several DesignIntentDocuments; pick --did from: ${names}`);
  return dids[0];
}

/**
 * The residency regimes of the compliance posture. `compliance.yaml` cannot
 * name allowed regions, so none is allowed: a region-tagged signal is refused.
 */
function residencyDeclaration(run: Resolved): ResidencyRegimeDeclaration {
  if (!run.config.residencyEnforcement.sourceFromCompliancePosture) {
    return { regimes: [], allowedRegionsByRegime: {} };
  }
  const [posture] = loadCompliancePosture({
    projectRoot: run.projectRoot,
    manifestPath: join(run.configDir, 'compliance.yaml'),
  });
  const regimes = posture!.spec.regimes
    .map((r) => r.id.toLowerCase())
    .filter((id) => clusterRequiresSegregation({ regimes: [id], allowedRegionsByRegime: {} }));
  return { regimes, allowedRegionsByRegime: {} };
}

/** Daily signal counts per source for the days before the detection window. */
function computeBaselines(
  signals: RawSignal[],
  config: SignalIngestionConfig,
  asOf: Date,
): PerSourceBaseline {
  const { windowMinutes, baselineDays } = config.flooding.detection;
  const end = asOf.getTime() - windowMinutes * 60_000;
  const baselines: PerSourceBaseline = {};
  const bySource = new Map<string, number[]>();
  for (const s of signals) {
    const source = String(s.metadata?.['adapterName']);
    bySource.set(source, [...(bySource.get(source) ?? []), s.sourceTimestamp.getTime()]);
  }
  for (const [source, times] of bySource) {
    const oldest = times.reduce((min, t) => Math.min(min, t), Infinity);
    const days = Math.max(0, Math.min(baselineDays, Math.ceil((end - oldest) / DAY_MS)));
    baselines[source] = Array.from(
      { length: days },
      (_, d) => times.filter((t) => t < end - d * DAY_MS && t >= end - (d + 1) * DAY_MS).length,
    );
  }
  return baselines;
}

export async function runSignalPipeline(
  ctx: SignalPipelineContext & { didName?: string },
): Promise<RunResult> {
  const run = resolveContext(ctx);
  if ('status' in run) return run;
  const { configDir, projectRoot, config, now } = run;
  const did = selectDid(configDir, ctx.didName);
  const compiled = did ? compileDid(did) : undefined;
  const residency = residencyDeclaration(run);
  const enforce = config.residencyEnforcement.enforcementPoints;
  const decisions: PipelineDecision[] = [];
  const warnings: string[] = [];

  return withSignalStoreLock(projectRoot, async () => {
    const adapter = new ManualSignalSourceAdapter({ dailyCapPerOperator: 0 });
    for (const record of readSignalRecords(projectRoot)) {
      adapter.addSignal(recordToSignal(record));
    }
    let signals = await adapter.fetchSignals(new Date(0));

    if (enforce.fetchSignals) {
      const filtered = filterSignalsByResidency(signals, residency, adapter.name);
      signals = filtered.permitted;
      for (const d of filtered.decisions) {
        decisions.push({ decision: d.decision, subject: d.sourceId, message: d.message });
      }
    }

    const { classified, languageDecisions } = classifySignals(signals, {
      config,
      asOf: now,
      adapterTiers: new Map([[adapter.name, adapter.defaultTier]]),
    });
    for (const d of languageDecisions) {
      decisions.push({ decision: d.decision, subject: d.sourceId, message: d.message });
    }

    const { clusters } = await clusterSignalsWithResidency(
      classified.map((c) => ({ ...c, adapterTier: adapter.defaultTier })),
      { config, partitionByRegion: enforce.clustering && clusterRequiresSegregation(residency) },
    );

    const quarantine = new FileQuarantineStore(projectRoot);
    const flooding = detectFlooding(
      classified.map((c) => c.signal),
      {
        config: config.flooding.detection,
        quarantineConfig: config.flooding.quarantine,
        perSourceBaselines: computeBaselines(signals, config, now),
        quarantineStore: quarantine,
        asOf: now,
      },
    );
    // An already quarantined or released burst is not a new finding.
    if (flooding.decision && (!config.flooding.quarantine.enabled || quarantine.added > 0)) {
      const sources = flooding.decision.flaggedSources.map((f) => f.sourceId).join(',');
      decisions.push({
        decision: flooding.decision.decision,
        subject: config.flooding.quarantine.enabled
          ? flooding.decision.decisionId
          : `${sources}:${utcDateKey(now)}`,
        message: flooding.decision.message,
      });
    }

    if (compiled) {
      for (const cluster of clusters) {
        cluster.saResonance = computeClusterSaResonance(cluster, compiled);
      }
    } else {
      warnings.push('no DesignIntentDocument: SA resonance is pending, nothing feeds D1');
    }

    const assessed = assessClusterSignificance(clusters, { config, asOf: now });
    for (const d of [...assessed.lowSaDecisions, ...assessed.outOfScopeDecisions]) {
      decisions.push({ decision: d.decision, subject: d.clusterId, message: d.message });
    }
    const d1 = aggregateD1FromClusters(assessed.assessments, config, {
      quarantineStore: quarantine,
      asOf: now,
    });

    const metricConfig = config.manualEntry.qualityMetric;
    if (metricConfig.enabled) {
      const metric = computeManualShareMetric(signals, {
        windowDays: metricConfig.windowDays,
        shareWarningThreshold: metricConfig.shareWarningThreshold,
        asOf: now,
      });
      if (metric.elevated && metric.decision) {
        decisions.push({
          decision: metric.decision.decision,
          subject: utcDateKey(now),
          message: metric.decision.message,
        });
      }
    }

    const active = quarantine.getActiveEntries(now);
    const report: PipelineReport = {
      generatedAt: now.toISOString(),
      didName: did?.metadata.name,
      signalCount: classified.length,
      clusters: assessed.assessments.map((a, i) => ({
        clusterId: a.cluster.clusterId,
        signalIds: a.cluster.members.map((m) => m.signal.sourceId),
        quarantinedSignalIds: a.cluster.members
          .map((m) => m.signal.sourceId)
          .filter((id) => quarantine.isQuarantined(id, now)),
        saResonance: a.cluster.saResonance,
        saBucket: a.saResonanceBucket,
        significance: a.tier2Significance,
        eligibleForD1: a.eligibleForD1,
        d1Raw: d1.clusters[i]!.rawScore,
        d1: d1.clusters[i]!.normalizedScore,
      })),
      quarantine: [...new Set(active.map((e) => e.decisionId))].map((decisionId) => {
        const entries = active.filter((e) => e.decisionId === decisionId);
        return {
          decisionId,
          signalCount: entries.length,
          expiresAt: entries[0]!.expiresAt.toISOString(),
        };
      }),
      decisions,
      warnings,
    };
    const reportPath = writeSignalReport(projectRoot, now, report);
    return { status: 'completed' as const, report, reportPath };
  });
}

// ── unquarantine ────────────────────────────────────────────────────────────

export type UnquarantineResult =
  | PipelineDisabled
  | { status: 'not-found' }
  | { status: 'released'; signalCount: number; decision: PipelineDecision };

export async function unquarantineSignals(
  ctx: SignalPipelineContext,
  decisionId: string,
): Promise<UnquarantineResult> {
  const run = resolveContext(ctx);
  if ('status' in run) return run;
  return withSignalStoreLock(run.projectRoot, () => {
    const result = unquarantineFlooded({
      store: new FileQuarantineStore(run.projectRoot),
      originalDecisionId: decisionId,
      asOf: run.now,
    });
    if (!result) return { status: 'not-found' as const };
    return {
      status: 'released' as const,
      signalCount: result.releasedSourceIds.length,
      decision: { decision: result.decision, subject: decisionId, message: result.message },
    };
  });
}
