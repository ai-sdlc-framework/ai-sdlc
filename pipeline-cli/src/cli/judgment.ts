/**
 * `cli-judgment`: operator tooling for the judgment layer. Measure a judgment
 * before promoting it (`eval`), replay logged answers under other thresholds
 * (`replay`), inspect the setup (`doctor`, `list`) and run one forced evaluation
 * (`ask`).
 *
 * Usage:
 *   cli-judgment doctor [--live]
 *   cli-judgment list
 *   cli-judgment ask <judgment-id> --input <json-file>
 *   cli-judgment eval <judgment-id> --corpus <jsonl> [--sweep <name>=<from>:<to>:<step>]
 *   cli-judgment replay --since <date> [--judgment <id>]
 *   cli-judgment shadow --since <date> [--judgment <id>]
 *   cli-judgment question-gate < question.json   (AISDLC-1443, called by the plugin hook)
 *   cli-judgment question-corpus [--out <jsonl>]   (AISDLC-1445, operator-question.auto-answer corpus)
 */

import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import yargs, { type Argv } from 'yargs';
import { hideBin } from 'yargs/helpers';
import {
  createBuiltInJudgmentProvider,
  createJudgmentCache,
  createJudgmentLogSink,
  getJudgmentDefinition,
  isLoopbackUrl,
  isModelAlias,
  judgmentEnforceDowngradeReason,
  listJudgmentDefinitions,
  loadJudgmentConfig,
  providerModelKey,
  readJudgmentLog,
  registerReviewJudgmentDefinitions,
  resolveJudgmentProvider,
  type JudgmentProvider,
  type ResolvedJudgmentConfig,
  type Thresholds,
} from '@ai-sdlc/reference';
import { registerDorStageBJudgment } from '../dor/stage-b-judgment.js';
import { dorCorpusToEvalJsonl } from '../dor/stage-b-judgment-corpus.js';
import {
  ALL_TASK_TYPES,
  convertCorpusToEvalJsonl,
  registerSubstrateJudgments,
  type ClassifierTaskType,
} from '../classifier/substrate/index.js';
import {
  JudgmentCliError,
  ageFilter,
  buildPromotion,
  collectAnswers,
  computeDeviationStats,
  composeOutcome,
  computeStats,
  evaluateOnce,
  parseSweep,
  parseThresholdOverrides,
  readCorpusFile,
  reportFileName,
  runSweep,
  summarizeCost,
  writeReportFile,
  type AnyDefinition,
  type Band,
} from '../judgment/eval.js';
import { now as clockNow } from '../clock.js';
import {
  judgeOperatorQuestion,
  readAnsweredDecisionsAtRef,
  type AutoAnswerRequest,
  type OperatorQuestion,
} from '../decisions/question-judgment.js';
import {
  autoAnswerCorpusJsonl,
  autoAnswerEnforceGuard,
  buildAutoAnswerCorpus,
  recordAutoAnswer,
} from '../decisions/question-auto-answer.js';
import { lastDigestDelivery, readGateLog } from '../decisions/digest-delivery.js';
import { readDecisionEvents } from '../decisions/event-log.js';

class UsageError extends Error {}

const MAX_INPUT_BYTES = 5 * 1024 * 1024;

type Env = Record<string, string | undefined>;

export interface JudgmentCliDeps {
  out?: (text: string) => void;
  err?: (text: string) => void;
  cwd?: string;
  env?: Env;
  loadConfig?: (opts: { workDir: string; env: Env }) => ResolvedJudgmentConfig;
  getProvider?: (name: string, config: ResolvedJudgmentConfig) => JudgmentProvider | undefined;
  getDefinition?: (id: string) => AnyDefinition | undefined;
  listDefinitions?: () => AnyDefinition[];
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** Standard input (question-gate); defaults to fd 0. */
  readStdin?: () => string;
  /** Answered decisions on main (question-gate); defaults to `origin/main` via git. */
  readAnswered?: typeof readAnsweredDecisionsAtRef;
  /** Writes an enforced auto-answer as a decision (question-gate); defaults to the event log. */
  recordAutoAnswer?: typeof recordAutoAnswer;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The `autoAnswer` part of a question-gate request, or undefined when absent or malformed. */
function parseAutoAnswerRequest(raw: unknown): AutoAnswerRequest | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.questionId !== 'string' || typeof r.question !== 'string') return undefined;
  const options = Array.isArray(r.options)
    ? r.options
        .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object')
        .map((o) => ({ id: str(o.id), description: str(o.description) }))
    : [];
  return {
    questionId: r.questionId,
    question: r.question,
    header: str(r.header),
    options,
    recommendedOptionId: typeof r.recommendedOptionId === 'string' ? r.recommendedOptionId : null,
    context: str(r.context),
    classCMarkers: Array.isArray(r.classCMarkers)
      ? r.classCMarkers.filter((m): m is string => typeof m === 'string')
      : [],
    rfcOpenQuestion: r.rfcOpenQuestion === true,
  };
}

interface Session {
  workDir: string;
  env: Env;
  config: ResolvedJudgmentConfig;
  artifactsDir: string;
  provider: JudgmentProvider | undefined;
}

interface CommonArgs {
  cwd?: string;
  config?: string;
  'artifacts-dir'?: string;
  threshold?: string[];
  'source-kind'?: string;
}

function resolveProvider(
  config: ResolvedJudgmentConfig,
  deps: JudgmentCliDeps,
): JudgmentProvider | undefined {
  if (!config.provider) return undefined;
  try {
    if (deps.getProvider) return deps.getProvider(config.provider, config);
    return (
      resolveJudgmentProvider(config.provider, config.providerOptions, config.model) ??
      createBuiltInJudgmentProvider(config.provider, {
        ...(config.model ? { model: config.model } : {}),
        ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
        timeoutMs: config.defaults.timeoutMs,
      })
    );
  } catch {
    return undefined;
  }
}

function openSession(args: CommonArgs, deps: JudgmentCliDeps): Session {
  const workDir = resolve(args.cwd ?? deps.cwd ?? process.cwd());
  const env: Env = { ...(deps.env ?? process.env) };
  if (args.config) env.AI_SDLC_JUDGMENT_CONFIG_PATH = resolve(workDir, args.config);
  const config = (deps.loadConfig ?? loadJudgmentConfig)({ workDir, env });
  const artifactsDir = resolve(
    workDir,
    args['artifacts-dir'] ?? env.ARTIFACTS_DIR ?? join('.ai-sdlc', 'artifacts'),
  );
  return { workDir, env, config, artifactsDir, provider: resolveProvider(config, deps) };
}

/** Remove any credential value from text before it reaches the output. */
function scrub(text: string, env: Env, provider: JudgmentProvider | undefined): string {
  const secret = provider ? env[provider.requires.envVar] : undefined;
  return secret && secret.length >= 4 ? text.split(secret).join('[redacted]') : text;
}

const modelOf = (config: ResolvedJudgmentConfig, provider: JudgmentProvider): string =>
  config.model ?? provider.modelId;

function requireDefinition(id: string, deps: JudgmentCliDeps): AnyDefinition {
  registerDorStageBJudgment();
  const def = (deps.getDefinition ?? getJudgmentDefinition)(id);
  if (!def) {
    const known = (deps.listDefinitions ?? listJudgmentDefinitions)().map((d) => d.id);
    throw new JudgmentCliError(
      `unknown judgment '${id}' (registered: ${known.length ? known.join(', ') : 'none'})`,
    );
  }
  return def;
}

function egressRefusal(def: AnyDefinition): string {
  return (
    `refused: judgment '${def.id}' sends '${def.egressClass}' data and this class is not allowed. ` +
    `Add '${def.egressClass}' to spec.egress.allow in the judgment config to allow it.`
  );
}

function effectiveMode(
  def: AnyDefinition,
  config: ResolvedJudgmentConfig,
  provider: JudgmentProvider | undefined,
): { configured: string; effective: string; reason?: string } {
  const configured = config.provider
    ? (config.judgments[def.id]?.mode ?? config.defaults.mode)
    : 'off';
  if (!config.provider || configured === 'off') return { configured, effective: 'off' };
  if (!provider) return { configured, effective: 'off', reason: 'provider-unavailable' };
  if (!config.egressAllow.includes(def.egressClass) && !isLoopbackUrl(provider.baseUrl)) {
    return { configured, effective: 'off', reason: 'egress-not-permitted' };
  }
  if (configured === 'enforce') {
    const reason = judgmentEnforceDowngradeReason(def, config, provider);
    if (reason) return { configured, effective: 'shadow', reason };
  }
  return { configured, effective: configured };
}

function thresholdsFor(
  def: AnyDefinition,
  config: ResolvedJudgmentConfig,
  key: string,
  overrides: Thresholds,
): Thresholds {
  return { ...(config.judgments[def.id]?.thresholds[key] ?? {}), ...overrides };
}

function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const fmt = (r: string[]): string =>
    r
      .map((c, i) => c.padEnd(widths[i]))
      .join('  ')
      .trimEnd();
  return [fmt(headers), ...rows.map(fmt)].join('\n');
}

// --- commands -----------------------------------------------------------

async function runDoctor(args: CommonArgs & { live?: boolean }, deps: JudgmentCliDeps) {
  const out = deps.out ?? ((t) => process.stdout.write(t));
  const s = openSession(args, deps);
  const enabled = !!s.config.provider;
  const provider = s.provider;
  const secret = provider ? s.env[provider.requires.envVar] : undefined;
  const keyPresent = !!secret && secret.trim() !== '';
  const model = s.config.model;
  const pinned = !!model && !isModelAlias(model);
  out(`judgment layer: ${enabled ? 'enabled' : 'disabled'}\n`);
  out(
    `provider: ${s.config.provider ?? '(none)'}${enabled && !provider ? ' (not registered)' : ''}\n`,
  );
  out(
    `credential${provider ? ` (${provider.requires.envVar})` : ''}: ${keyPresent ? 'present' : 'missing'}\n`,
  );
  out(`model: ${model ?? '(not set)'} (${pinned ? 'pinned' : 'not pinned to an exact version'})\n`);
  if (!args.live) return 0;
  if (!provider || !keyPresent) {
    (deps.err ?? ((t) => process.stderr.write(t)))(
      'live check skipped: needs a registered provider and its credential\n',
    );
    return 1;
  }
  try {
    const res = await provider.evaluate({
      state: 'ping',
      consumerLabel: 'cli-judgment-doctor',
      questions: { ok: { type: 'noul', instructions: 'Is the text non-empty?' } },
    });
    out(`live: ok, modelVersion ${res.modelVersion}, latency ${res.latencyMs}ms\n`);
    return 0;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    (deps.err ?? ((t) => process.stderr.write(t)))(
      `live: failed: ${scrub(msg, s.env, provider)}\n`,
    );
    return 1;
  }
}

async function runDorCorpus(
  args: CommonArgs & { 'corpus-root'?: string; out?: string },
  deps: JudgmentCliDeps,
) {
  const out = deps.out ?? ((t) => process.stdout.write(t));
  const workDir = resolve(args.cwd ?? deps.cwd ?? process.cwd());
  const root = resolve(workDir, args['corpus-root'] ?? join('spec', 'dor-corpus'));
  let text: string;
  try {
    text = await dorCorpusToEvalJsonl(root);
  } catch (e) {
    throw new JudgmentCliError(
      `cannot read the readiness corpus '${root}': ${(e as Error).message}`,
    );
  }
  if (args.out) {
    writeFileSync(resolve(workDir, args.out), text, { mode: 0o600 });
    out(`wrote ${text.split('\n').filter(Boolean).length} items to ${args.out}\n`);
  } else {
    out(text);
  }
  return 0;
}

function runList(args: CommonArgs, deps: JudgmentCliDeps) {
  const out = deps.out ?? ((t) => process.stdout.write(t));
  const s = openSession(args, deps);
  registerDorStageBJudgment();
  const defs = (deps.listDefinitions ?? listJudgmentDefinitions)();
  if (defs.length === 0) {
    out('no judgments registered\n');
    return 0;
  }
  const rows = defs.map((d) => {
    const m = effectiveMode(d, s.config, s.provider);
    return [
      d.id,
      String(d.version),
      d.riskClass,
      d.direction,
      d.egressClass,
      m.configured,
      m.reason ? `${m.effective} (${m.reason})` : m.effective,
    ];
  });
  out(
    `${table(['id', 'version', 'riskClass', 'direction', 'egressClass', 'configured', 'effective'], rows)}\n`,
  );
  return 0;
}

function readJsonFile(path: string): unknown {
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.size > MAX_INPUT_BYTES) {
      throw new JudgmentCliError(
        `input '${path}' must be a regular file under ${MAX_INPUT_BYTES} bytes`,
      );
    }
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    if (e instanceof JudgmentCliError) throw e;
    throw new JudgmentCliError(`cannot read '${path}' as JSON`);
  }
}

async function runAsk(args: CommonArgs & { id: string; input: string }, deps: JudgmentCliDeps) {
  const out = deps.out ?? ((t) => process.stdout.write(t));
  const err = deps.err ?? ((t) => process.stderr.write(t));
  const def = requireDefinition(args.id, deps);
  const s = openSession(args, deps);
  const input = readJsonFile(resolve(s.workDir, args.input));
  const overrides = parseThresholdOverrides(args.threshold ?? []);
  const sourceKind = args['source-kind'] ?? 'backlog';
  if (!s.config.provider || !s.provider) {
    err('refused: no judgment provider is configured (set spec.provider in the judgment config)\n');
    return 1;
  }
  const rec = await evaluateOnce(def, input, {
    config: s.config,
    getProvider: () => s.provider,
    sourceKind,
  });
  if (rec.answers === null) {
    const reason = rec.outcome.kind === 'abstain' ? rec.outcome.reason : 'unknown';
    err(`${reason === 'egress-not-permitted' ? egressRefusal(def) : `no answers: ${reason}`}\n`);
    return 1;
  }
  const key = providerModelKey(s.provider.name, modelOf(s.config, s.provider));
  const thresholds = thresholdsFor(def, s.config, key, overrides);
  const outcome = composeOutcome(def, rec.answers, input, thresholds, sourceKind);
  out(
    `${JSON.stringify(
      {
        judgment: def.id,
        provider: key,
        modelVersion: rec.modelVersion,
        latencyMs: rec.latencyMs,
        answers: rec.answers,
        thresholds,
        outcome,
      },
      null,
      2,
    )}\n`,
  );
  return 0;
}

async function runExportCorpus(
  args: CommonArgs & { 'task-type': string; 'corpus-dir'?: string; out?: string },
  deps: JudgmentCliDeps,
) {
  const out = deps.out ?? ((t) => process.stdout.write(t));
  const taskType = args['task-type'];
  if (!(ALL_TASK_TYPES as readonly string[]).includes(taskType)) {
    throw new JudgmentCliError(
      `unknown task type '${taskType}' (known: ${ALL_TASK_TYPES.join(', ')})`,
    );
  }
  const workDir = resolve(args.cwd ?? deps.cwd ?? process.cwd());
  const jsonl = convertCorpusToEvalJsonl(
    workDir,
    taskType as ClassifierTaskType,
    args['corpus-dir'] ? resolve(workDir, args['corpus-dir']) : undefined,
  );
  if (args.out) {
    writeFileSync(resolve(workDir, args.out), jsonl, { mode: 0o600 });
    out(`wrote ${jsonl.split('\n').filter(Boolean).length} rows to ${args.out}\n`);
  } else {
    out(jsonl);
  }
  return 0;
}

const pct = (x: number | null): string => (x === null ? 'n/a' : `${(x * 100).toFixed(1)}%`);

async function runEval(
  args: CommonArgs & { id: string; corpus: string; sweep?: string; 'use-cache'?: boolean },
  deps: JudgmentCliDeps,
) {
  const out = deps.out ?? ((t) => process.stdout.write(t));
  const def = requireDefinition(args.id, deps);
  if (typeof def.agrees !== 'function') {
    throw new JudgmentCliError(
      `judgment '${def.id}' has no agrees(); eval cannot compare with labels`,
    );
  }
  const s = openSession(args, deps);
  const overrides = parseThresholdOverrides(args.threshold ?? []);
  const sweepSpec = args.sweep ? parseSweep(args.sweep) : undefined;
  const sourceKind = args['source-kind'] ?? 'backlog';
  const corpus = readCorpusFile(resolve(s.workDir, args.corpus));
  const provider = s.provider;
  const model = provider ? modelOf(s.config, provider) : (s.config.model ?? 'none');
  const providerName = provider?.name ?? s.config.provider ?? 'none';
  const key = providerModelKey(providerName, model);

  const collected = await collectAnswers(def, corpus, {
    config: s.config,
    getProvider: () => provider,
    // A planted cache entry could inflate act-band precision, so reads are opt-in.
    ...(args['use-cache'] ? { cache: createJudgmentCache(s.artifactsDir) } : {}),
    sourceKind,
    ...(deps.now ? { now: deps.now } : {}),
  });
  const nowDate = (deps.now ?? clockNow)();
  // Only labels old enough count (OQ-8); a definition without the setting keeps every item.
  const { kept: items, tooYoung } = ageFilter(def, collected, nowDate);
  const thresholds = thresholdsFor(def, s.config, key, overrides);
  const stats = computeStats(def, items, thresholds, sourceKind);
  const deviation = computeDeviationStats(def, items, thresholds, sourceKind);
  const recorded = items.filter((i) => i.recorded).length;
  const cost = summarizeCost(items);
  const sweep = sweepSpec ? runSweep(def, items, thresholds, sweepSpec, sourceKind) : undefined;

  const reasons = new Map<string, number>();
  for (const i of items) {
    if (i.abstainReason) reasons.set(i.abstainReason, (reasons.get(i.abstainReason) ?? 0) + 1);
  }
  const notes: string[] = [];
  if (reasons.has('egress-not-permitted')) notes.push(egressRefusal(def));
  if (reasons.has('disabled')) {
    notes.push('the judgment layer is disabled or the provider is unavailable; items abstained');
  }

  const date = nowDate.toISOString().slice(0, 10);
  const fileName = reportFileName({ id: def.id, provider: providerName, model, date });
  const relPath = join('.ai-sdlc', 'judgment-evals', fileName);
  const promotion = buildPromotion(def, key, stats, relPath, cost.cacheHits, deviation, date);
  const report = {
    judgmentId: def.id,
    version: def.version,
    riskClass: def.riskClass,
    provider: providerName,
    model,
    date,
    corpus: basename(args.corpus),
    thresholds,
    ...stats,
    coverage: stats.shares.act,
    ...(typeof def.labelMinAgeDays === 'number'
      ? { labelMinAgeDays: def.labelMinAgeDays, labelsTooYoung: tooYoung }
      : {}),
    ...(deviation ? { deviation } : {}),
    recordedAnswers: recorded,
    latencyMs: cost.latencyMs,
    calls: cost.calls,
    cacheHits: cost.cacheHits,
    totalInputTokens: cost.totalInputTokens,
    totalCostUsd: cost.totalCostUsd,
    abstainReasons: Object.fromEntries(reasons),
    ...(sweepSpec ? { sweep: { spec: sweepSpec, rows: sweep } } : {}),
    promotion: { key, met: promotion.met, statement: promotion.statement },
    notes,
  };
  writeReportFile(s.workDir, fileName, report);

  const bands = (['act', 'escalate', 'abstain'] as Band[])
    .map((b) => `${b} ${stats.counts[b]} (${pct(stats.shares[b])})`)
    .join(', ');
  out(`judgment ${def.id} v${def.version} on ${key}: n=${stats.n}\n`);
  out(`bands: ${bands}\n`);
  out(
    `act-band precision: ${pct(stats.actBandPrecision)} (${stats.actAgreeing}/${stats.counts.act})\n`,
  );
  out(`coverage (would have answered): ${pct(stats.shares.act)}\n`);
  if (typeof def.labelMinAgeDays === 'number') {
    out(`labels younger than ${def.labelMinAgeDays} days left out: ${tooYoung}\n`);
  }
  if (deviation) {
    out(
      `deviation set: n=${deviation.n}, accuracy ${pct(deviation.accuracy)} (${deviation.correct}/${deviation.n})\n`,
    );
  }
  if (recorded > 0) out(`answers recorded in the corpus (no provider call): ${recorded}\n`);
  out(
    `latency p50 ${cost.latencyMs.p50 ?? 'n/a'}ms p95 ${cost.latencyMs.p95 ?? 'n/a'}ms; ` +
      `${cost.calls} calls, ${cost.cacheHits} cache hits; input tokens ${cost.totalInputTokens}; cost $${cost.totalCostUsd.toFixed(6)}\n`,
  );
  if (stats.confusion) {
    out('confusion (decision rows, label columns):\n');
    out(`${JSON.stringify(stats.confusion.rows)}\n`);
  } else {
    out('confusion: not shown (too many distinct decisions or labels)\n');
  }
  if (sweep && sweepSpec) {
    out(`sweep ${sweepSpec.name}:\n`);
    out(
      `${table(
        [sweepSpec.name, 'act', 'escalate', 'abstain', 'actBandPrecision'],
        sweep.map((r) => [
          String(r.value),
          String(r.counts.act),
          String(r.counts.escalate),
          String(r.counts.abstain),
          pct(r.actBandPrecision),
        ]),
      )}\n`,
    );
  }
  for (const n of notes) out(`note: ${n}\n`);
  out(`report written to ${relPath}\n`);
  out(`${promotion.statement}\n`);
  out(`promotion snippet:\n${promotion.snippet}\n`);
  return 0;
}

function parseSince(text: string): Date {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : new Date(text);
  if (Number.isNaN(d.getTime()))
    throw new JudgmentCliError(`--since '${text}' is not a valid date`);
  return d;
}

async function runReplay(
  args: CommonArgs & { since: string; judgment?: string },
  deps: JudgmentCliDeps,
) {
  const out = deps.out ?? ((t) => process.stdout.write(t));
  const s = openSession(args, deps);
  const since = parseSince(args.since);
  const overrides = parseThresholdOverrides(args.threshold ?? []);
  const hasOverrides = Object.keys(overrides).length > 0;
  const sourceKind = args['source-kind'] ?? 'backlog';
  const log = readJudgmentLog(s.artifactsDir, {
    since,
    ...(args.judgment ? { judgmentId: args.judgment } : {}),
  });
  const ids = [...new Set(log.entries.map((e) => e.judgmentId))].sort();
  out(
    `replay since ${since.toISOString()}: ${log.entries.length} records, ${ids.length} judgments` +
      `${log.malformedLines ? `, ${log.malformedLines} malformed lines skipped` : ''}\n`,
  );
  for (const id of ids) {
    const def = (deps.getDefinition ?? getJudgmentDefinition)(id);
    const entries = log.entries.filter((e) => e.judgmentId === id);
    if (!def) {
      out(`${id}: ${entries.length} records, definition not registered, skipped\n`);
      continue;
    }
    const counts: Record<Band, number> = { act: 0, escalate: 0, abstain: 0 };
    let withAnswers = 0;
    let errors = 0;
    let comparable = 0;
    let reproduced = 0;
    let incumbents = 0;
    let incumbentAgree = 0;
    for (const e of entries) {
      if (!e.answers) {
        counts.abstain += 1;
        continue;
      }
      withAnswers += 1;
      const key = e.provider && e.modelVersion ? providerModelKey(e.provider, e.modelVersion) : '';
      const thresholds = {
        ...(e.thresholds ?? s.config.judgments[id]?.thresholds[key] ?? {}),
        ...overrides,
      };
      // The log keeps the state hash, not the input, so compose runs without it.
      let outcome;
      try {
        outcome = def.compose(e.answers, undefined, thresholds, {
          permissiveAllowed: def.direction === 'bidirectional' && sourceKind === 'backlog',
          ...(def.agrees ? { agrees: def.agrees.bind(def) } : {}),
          ...(def.capabilityId ? { capabilityId: def.capabilityId } : {}),
        });
      } catch {
        errors += 1;
        continue;
      }
      counts[outcome.kind] += 1;
      if (!hasOverrides && e.thresholds && e.outcome) {
        comparable += 1;
        if (JSON.stringify(outcome) === JSON.stringify(e.outcome)) reproduced += 1;
      }
      if (e.incumbent !== null && outcome.kind === 'act' && typeof def.agrees === 'function') {
        incumbents += 1;
        try {
          if (def.agrees(outcome.decision, e.incumbent) === true) incumbentAgree += 1;
        } catch {
          // a throwing comparison counts as disagreement
        }
      }
    }
    out(
      `${id}: ${entries.length} records, ${withAnswers} with answers; ` +
        `act ${counts.act}, escalate ${counts.escalate}, abstain ${counts.abstain}` +
        `${errors ? `; ${errors} could not be recomputed` : ''}\n`,
    );
    if (!hasOverrides) {
      out(`  logged outcomes reproduced: ${reproduced}/${comparable}\n`);
    }
    out(
      `  incumbent agreement: ${incumbents === 0 ? 'n/a' : `${incumbentAgree}/${incumbents} (${pct(incumbentAgree / incumbents)})`}\n`,
    );
  }
  return 0;
}

/**
 * Summarise shadow records against the incumbent decision. A shadow record logs
 * an abstain, so the would-be decision is recomputed from the logged answers.
 * Records without an incumbent, and records whose recomputed outcome is not an
 * act, are counted apart and excluded from the agreement rate.
 */
async function runShadow(
  args: CommonArgs & { since: string; judgment?: string },
  deps: JudgmentCliDeps,
) {
  const out = deps.out ?? ((t) => process.stdout.write(t));
  const s = openSession(args, deps);
  const since = parseSince(args.since);
  const sourceKind = args['source-kind'] ?? 'backlog';
  const log = readJudgmentLog(s.artifactsDir, {
    since,
    ...(args.judgment ? { judgmentId: args.judgment } : {}),
  });
  const shadow = log.entries.filter((e) => e.effectiveMode === 'shadow');
  const ids = [...new Set(shadow.map((e) => e.judgmentId))].sort();
  out(`shadow since ${since.toISOString()}: ${shadow.length} records, ${ids.length} judgments\n`);
  for (const id of ids) {
    const def = (deps.getDefinition ?? getJudgmentDefinition)(id);
    const entries = shadow.filter((e) => e.judgmentId === id);
    if (!def || typeof def.agrees !== 'function') {
      out(`${id}: ${entries.length} records, no registered agrees(), skipped\n`);
      continue;
    }
    let noIncumbent = 0;
    let noDecision = 0;
    let agree = 0;
    let disagree = 0;
    for (const e of entries) {
      if (e.incumbent === null || e.incumbent === undefined) {
        noIncumbent += 1;
        continue;
      }
      let decision: unknown;
      try {
        const key =
          e.provider && e.modelVersion ? providerModelKey(e.provider, e.modelVersion) : '';
        const thresholds = e.thresholds ?? s.config.judgments[id]?.thresholds[key] ?? {};
        const outcome = e.answers
          ? def.compose(e.answers, undefined, thresholds, {
              permissiveAllowed: def.direction === 'bidirectional' && sourceKind === 'backlog',
              agrees: def.agrees.bind(def),
              ...(def.capabilityId ? { capabilityId: def.capabilityId } : {}),
            })
          : undefined;
        if (outcome?.kind !== 'act') {
          noDecision += 1;
          continue;
        }
        decision = outcome.decision;
      } catch {
        noDecision += 1;
        continue;
      }
      let ok = false;
      try {
        ok = def.agrees(decision, e.incumbent) === true;
      } catch {
        // a throwing comparison counts as disagreement
      }
      if (ok) agree += 1;
      else disagree += 1;
    }
    const compared = agree + disagree;
    out(
      `${id}: ${entries.length} shadow records; ` +
        `agreement ${compared === 0 ? 'n/a' : `${agree}/${compared} (${pct(agree / compared)})`}; ` +
        `disagree ${disagree}; no incumbent ${noIncumbent}; no decision ${noDecision}\n`,
    );
  }
  return 0;
}

/**
 * Checks 2 and 3 of the operator-question gate (AISDLC-1443). Reads
 * `{ summary, options, skipReversibility }` on stdin and prints the two
 * results as JSON. With no provider it prints `{}` before touching git, so
 * the hook costs one process start when the layer is off.
 */
async function runQuestionGate(args: CommonArgs, deps: JudgmentCliDeps) {
  const out = deps.out ?? ((t) => process.stdout.write(t));
  const raw = JSON.parse((deps.readStdin ?? (() => readFileSync(0, 'utf8')))()) as Partial<
    OperatorQuestion & { skipReversibility: boolean; autoAnswer: unknown; sessionName: string }
  >;
  if (typeof raw.summary !== 'string' || raw.summary.trim() === '') {
    throw new UsageError('question-gate: stdin must carry a non-empty "summary"');
  }
  const question: OperatorQuestion = {
    summary: raw.summary,
    options: Array.isArray(raw.options)
      ? raw.options.filter(
          (o): o is { id: string; description: string } =>
            !!o && typeof o.id === 'string' && typeof o.description === 'string',
        )
      : [],
  };
  const s = openSession(args, deps);
  if (!s.config.provider || !s.provider) {
    out('{}\n');
    return 0;
  }
  const provider = s.provider;
  const answered = (deps.readAnswered ?? readAnsweredDecisionsAtRef)(s.workDir);
  const autoAnswer = parseAutoAnswerRequest(raw.autoAnswer);
  const now = deps.now ?? clockNow;
  const record = deps.recordAutoAnswer ?? recordAutoAnswer;
  const result = await judgeOperatorQuestion(
    question,
    answered,
    {
      config: s.config,
      getProvider: () => provider,
      sinks: [createJudgmentLogSink({ artifactsDir: s.artifactsDir })],
      consumerLabel: 'question-gate',
    },
    {
      ...(args['source-kind'] ? { sourceKind: args['source-kind'] } : {}),
      skipReversibility: raw.skipReversibility === true,
      ...(autoAnswer
        ? {
            autoAnswer,
            enforceGuard: autoAnswerEnforceGuard({
              env: s.env,
              lastDeliveryAt: () => lastDigestDelivery(s.workDir)?.deliveredAt ?? null,
              readEvents: () => readDecisionEvents({ workDir: s.workDir }).events,
              now,
            }),
            recordAnswer: (req, d, key) =>
              record({
                workDir: s.workDir,
                questionId: req.questionId,
                question: req.question,
                options: req.options,
                chosenIndex: Number(d.option.replace(/^option-/, '')) - 1,
                probability: d.probability,
                providerModelKey: key,
                recommendedOptionId: req.recommendedOptionId ?? null,
                ...(typeof raw.sessionName === 'string' ? { sessionName: raw.sessionName } : {}),
                now: now(),
              }),
          }
        : {}),
    },
  );
  out(`${JSON.stringify(result)}\n`);
  return 0;
}

/**
 * Export the `operator-question.auto-answer` corpus (AISDLC-1445): shadow
 * predictions from the judgment log joined by `questionId` to the operator's
 * answers the label hook wrote to the question-gate log. Labels younger than
 * 28 days are left out (OQ-8).
 */
function runQuestionCorpus(
  args: CommonArgs & { out?: string; 'min-age-days'?: number },
  deps: JudgmentCliDeps,
) {
  const out = deps.out ?? ((t) => process.stdout.write(t));
  const err = deps.err ?? ((t) => process.stderr.write(t));
  const workDir = resolve(args.cwd ?? deps.cwd ?? process.cwd());
  const env: Env = { ...(deps.env ?? process.env) };
  const artifactsDir = resolve(
    workDir,
    args['artifacts-dir'] ?? env.ARTIFACTS_DIR ?? join('.ai-sdlc', 'artifacts'),
  );
  const corpus = buildAutoAnswerCorpus({
    predictions: readJudgmentLog(artifactsDir, {
      judgmentId: 'operator-question.auto-answer',
    }).entries,
    gate: readGateLog(workDir, '0000-00-00'),
    now: (deps.now ?? clockNow)(),
    ...(typeof args['min-age-days'] === 'number' ? { minAgeDays: args['min-age-days'] } : {}),
  });
  const jsonl = autoAnswerCorpusJsonl(corpus);
  const summary =
    `${corpus.rows.length} rows (${corpus.rows.filter((r) => r.deviation).length} deviations); ` +
    `${corpus.predictions} predictions, ${corpus.tooYoung} labels too young, ${corpus.unlabelled} unlabelled\n`;
  if (args.out) {
    writeFileSync(resolve(workDir, args.out), jsonl, { mode: 0o600 });
    out(`wrote ${summary}`);
  } else {
    out(jsonl);
    err(summary);
  }
  return 0;
}

// --- yargs wiring -------------------------------------------------------

function commonOptions<T>(y: Argv<T>) {
  return y
    .option('cwd', { type: 'string', describe: 'Working directory (default: current directory).' })
    .option('config', {
      type: 'string',
      describe: 'Judgment config file to use instead of the one on the trusted base branch.',
    })
    .option('artifacts-dir', {
      type: 'string',
      describe: 'Artifacts directory (default: $ARTIFACTS_DIR or .ai-sdlc/artifacts).',
    });
}

function thresholdOptions<T>(y: Argv<T>) {
  return y
    .option('threshold', {
      type: 'string',
      array: true,
      describe: 'Threshold override <name>=<number>; repeatable.',
    })
    .option('source-kind', {
      type: 'string',
      describe: 'Kind of the work items (default: backlog); only backlog may decide permissively.',
    });
}

/** Build the yargs router. `exitCode` receives the handler's result. */
export function buildJudgmentCli(
  argv: string[],
  deps: JudgmentCliDeps,
  setResult: (p: Promise<number>) => void,
): Argv {
  const run = (fn: () => number | Promise<number>) => setResult(Promise.resolve().then(fn));
  // The classifier substrate's judgments are part of the built-in catalog.
  if (!deps.getDefinition) registerSubstrateJudgments();
  return commonOptions(yargs(argv))
    .scriptName('cli-judgment')
    .command(
      'doctor',
      'Report whether the layer is enabled, the provider, key presence and model pinning.',
      (y) => y.option('live', { type: 'boolean', describe: 'Send one minimal request.' }),
      (a) => run(() => runDoctor(a as never, deps)),
    )
    .command(
      'list',
      'List registered judgments with their configured and effective modes.',
      (y) => y,
      (a) => run(() => runList(a as never, deps)),
    )
    .command(
      'dor-corpus [corpus-root]',
      'Convert the readiness corpus (default spec/dor-corpus) to eval JSONL for dor.stage-b.',
      (y) =>
        y
          .positional('corpus-root', { type: 'string' })
          .option('out', { type: 'string', describe: 'Write the JSONL to this file.' }),
      (a) => run(() => runDorCorpus(a as never, deps)),
    )
    .command(
      'ask <id>',
      'Run one forced evaluation and print answers, outcome and thresholds.',
      (y) =>
        thresholdOptions(y)
          .positional('id', { type: 'string', demandOption: true })
          .option('input', { type: 'string', demandOption: true, describe: 'JSON input file.' }),
      (a) => run(() => runAsk(a as never, deps)),
    )
    .command(
      'eval <id>',
      'Measure a judgment over a labelled JSONL corpus and print the promotion snippet.',
      (y) =>
        thresholdOptions(y)
          .positional('id', { type: 'string', demandOption: true })
          .option('corpus', { type: 'string', demandOption: true, describe: 'JSONL corpus.' })
          .option('sweep', {
            type: 'string',
            describe: 'Recompute across a threshold range: <name>=<from>:<to>:<step>.',
          })
          .option('use-cache', {
            type: 'boolean',
            describe: 'Serve answers from the judgment cache (the report then cannot be promoted).',
          }),
      (a) => run(() => runEval(a as never, deps)),
    )
    .command(
      'export-corpus <task-type>',
      'Turn a classifier calibration corpus with operator overrides into eval JSONL.',
      (y) =>
        y
          .positional('task-type', { type: 'string', demandOption: true })
          .option('corpus-dir', {
            type: 'string',
            describe: 'Corpus directory (default: .ai-sdlc/classifier-corpus).',
          })
          .option('out', { type: 'string', describe: 'Write the JSONL here instead of stdout.' }),
      (a) => run(() => runExportCorpus(a as never, deps)),
    )
    .command(
      'replay',
      'Recompute logged outcomes under other thresholds; no provider calls.',
      (y) =>
        thresholdOptions(y)
          .option('since', { type: 'string', demandOption: true, describe: 'Start date.' })
          .option('judgment', { type: 'string', describe: 'Only this judgment id.' }),
      (a) => run(() => runReplay(a as never, deps)),
    )
    .command(
      'shadow',
      'Summarise shadow records against the incumbent decision; no provider calls.',
      (y) =>
        thresholdOptions(y)
          .option('since', { type: 'string', demandOption: true, describe: 'Start date.' })
          .option('judgment', { type: 'string', describe: 'Only this judgment id.' }),
      (a) => run(() => runShadow(a as never, deps)),
    )
    .command(
      'question-gate',
      'Operator-question gate checks 2 and 3 (already decided, own class); JSON on stdin and stdout.',
      (y) =>
        y.option('source-kind', {
          type: 'string',
          describe: 'Kind of the work item; only backlog may decide permissively.',
        }),
      (a) => run(() => runQuestionGate(a as never, deps)),
    )
    .command(
      'question-corpus',
      'Join operator-question.auto-answer shadow predictions to operator answers as eval JSONL.',
      (y) =>
        y
          .option('out', { type: 'string', describe: 'Write the JSONL here instead of stdout.' })
          .option('min-age-days', {
            type: 'number',
            describe: 'Minimum label age in days (default 28, RFC-0049 OQ-8).',
          }),
      (a) => run(() => runQuestionCorpus(a as never, deps)),
    )
    .demandCommand(
      1,
      'Choose a command: doctor, list, dor-corpus, ask, eval, export-corpus, replay, shadow, question-gate or question-corpus.',
    )
    .strict()
    .exitProcess(false)
    .help();
}

/** Run the CLI and resolve to a process exit code. */
export async function runJudgmentCli(
  argv: string[] = hideBin(process.argv),
  deps: JudgmentCliDeps = {},
): Promise<number> {
  const err = deps.err ?? ((t: string) => process.stderr.write(t));
  registerReviewJudgmentDefinitions();
  let result: Promise<number> | undefined;
  try {
    await buildJudgmentCli(argv, deps, (p) => {
      result = p;
    })
      .fail((msg, e) => {
        throw e ?? new UsageError(msg);
      })
      .parseAsync();
    return result ? await result : 0;
  } catch (e) {
    err(`error: ${e instanceof Error ? e.message : String(e)}\n`);
    return e instanceof JudgmentCliError ? 1 : 2;
  }
}
