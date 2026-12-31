import type {
  ComposeContext,
  EgressClass,
  JudgmentDefinition,
  JudgmentOutcome,
  Thresholds,
} from './definition.js';
import {
  providerModelKey,
  type JudgmentMode,
  type PromotionRecord,
  type ResolvedJudgmentConfig,
} from './config.js';
import { resolveJudgmentProvider } from './registry.js';
import { snapshotJudgmentDefinition } from './catalog.js';
import { canonicalJson, sha256Hex } from './question-hash.js';
import { judgmentCacheKey, type JudgmentCache } from './cache.js';
import type { JudgmentCircuit } from './circuit.js';
import { redactJsonValue as redactValue } from './redact-json.js';
import { recordModelCall } from '../usage/reporter.js';
import type {
  JsonValue,
  JudgmentAnswer,
  JudgmentProvider,
  JudgmentQuestion,
  JudgmentResponse,
} from './types.js';

export type CapabilityReport = 'live' | 'shadow' | 'degraded';

/** One record per evaluation, handed to every sink. */
export interface JudgmentEvaluationRecord {
  ts: string;
  judgmentId: string;
  version: number;
  consumerLabel: string;
  questionSetHash: string | null;
  stateHash: string | null;
  /** Provider name, or null when none was used. */
  provider: string | null;
  /** Active provider@model key, or null when none. */
  providerModelKey: string | null;
  modelVersion: string | null;
  /** Effective mode the evaluation ran in. */
  mode: JudgmentMode;
  /** Mode the config asked for, when it differs from the effective mode. */
  configuredMode?: JudgmentMode;
  /** Why an enforce judgment ran as shadow. */
  downgradeReason?: string;
  answers: Record<string, JudgmentAnswer> | null;
  thresholds: Thresholds | null;
  outcome: JudgmentOutcome<unknown>;
  latencyMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  /** True when the provider was called. */
  called: boolean;
  /** Input tokens times the provider's declared input rate; 0 on a cache hit; null when unknown. */
  costUsd: number | null;
  /** True when the answers came from the content-addressed cache. */
  cacheHit: boolean;
  /** Why the cache was not read: `enforce` evaluations never read it (writes continue). */
  cacheMissReason?: 'enforce';
  /** What the existing (pre-judgment) path decided, supplied by the caller. */
  incumbent?: unknown;
  sourceKind?: string;
  /** Caller id of the thing judged (the question-gate `questionId`), so a label can be joined later. */
  subjectId?: string;
  /** Set when a provider was configured but could not be used. */
  providerUnavailableReason?: string;
  /** `provider-error` only: the thrown error's kind (`auth`, `network`, ...), or `unknown`. */
  errorKind?: string;
  /** `provider-error` only: the thrown message, secret-scrubbed, at most 300 characters. */
  errorMessage?: string;
  /** `answer-mismatch` only: ids of the questions whose answer failed `answerMatches`. */
  failedQuestionIds?: string[];
  /** `answer-mismatch` only: why the first failed question's answer did not match. */
  failedQuestionReason?: string;
  taskId?: string;
}

const ERROR_MESSAGE_MAX = 300;

/**
 * Longest a usage report waits for the ledger lock. The wait blocks the event
 * loop, so a report that cannot get the lock in time is dropped.
 */
const USAGE_LOCK_WAIT_MS = 200;

/** A short, key-free description of a thrown provider error. Never includes request or state. */
function describeProviderError(err: unknown): { errorKind: string; errorMessage: string } {
  const kind = (err as { kind?: unknown } | null)?.kind;
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const scrubbed = raw
    .replace(/\b(sk|key|tok|ghp|xox[a-z])[-_][A-Za-z0-9_-]{8,}/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    errorKind: typeof kind === 'string' && kind !== '' ? kind : 'unknown',
    errorMessage: scrubbed.slice(0, ERROR_MESSAGE_MAX),
  };
}

export interface JudgmentSink {
  record(record: JudgmentEvaluationRecord): void | Promise<void>;
}

export interface EvaluateJudgmentContext {
  config: ResolvedJudgmentConfig;
  /** Provider lookup; defaults to the registered-provider registry. */
  getProvider?: (name: string) => JudgmentProvider | undefined;
  /** Kind of the work item; only `'backlog'` is trusted for permissive decisions. */
  sourceKind?: string;
  taskId?: string;
  /** What the existing path decided for this input; recorded so agreement can be computed. */
  incumbent?: unknown;
  /** Content-addressed answer cache; used only when `defaults.cache` is true and the model is exact. */
  cache?: JudgmentCache;
  sinks?: JudgmentSink[];
  /** Cost-attribution tag sent with the request. Defaults to the judgment id. */
  consumerLabel?: string;
  /** Called once per evaluation when the definition names a capability. */
  onCapabilityOutcome?: (report: {
    capabilityId: string;
    outcome: CapabilityReport;
    reason?: string;
  }) => void;
  /** Caller id of the thing judged; logged so a later label can be joined to the prediction. */
  subjectId?: string;
  /**
   * Extra conditions an `enforce` evaluation must meet, for a definition that
   * declares `requiresEnforceGuard`. Returns the downgrade reason, or undefined
   * to allow `enforce`. Absent or throwing means `shadow`.
   */
  enforceGuard?: (info: {
    providerModelKey: string;
    promotion?: PromotionRecord;
  }) => string | undefined;
  /** Skips a definition whose billed answers keep failing to match (AISDLC-1598). */
  circuit?: JudgmentCircuit;
  /** Clock for tests. */
  now?: () => Date;
}

const ALIAS_RE = /(^|[-:@])(latest|preview|beta|exp|nightly)$/i;
const CORPUS_MIN_N = 50;

/** A provider-supplied reason, stripped of control characters and capped; undefined when empty. */
function cleanReason(reason: unknown): string | undefined {
  if (typeof reason !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const text = reason.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim();
  return text ? text.slice(0, 300) : undefined;
}

/** True when a URL points at the local machine (the only egress exemption). */
export function isLoopbackUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === 'localhost' || host === '[::1]' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host)
    );
  } catch {
    return false;
  }
}

/** The corpus-path promotion bar for a risk class (RFC section 8). */
export function promotionCorpusBar(riskClass: JudgmentDefinition<unknown, unknown>['riskClass']): {
  minN: number;
  minActBandPrecision: number;
} {
  return { minN: CORPUS_MIN_N, minActBandPrecision: riskClass === 'relax' ? 0.95 : 0.9 };
}

/**
 * Whether a promotion record satisfies the bar for a risk class (RFC section 8),
 * plus the definition's deviation bar when it declares one (OQ-8).
 */
export function promotionSatisfies(
  riskClass: JudgmentDefinition<unknown, unknown>['riskClass'],
  record: PromotionRecord | undefined,
  deviationBar?: JudgmentDefinition<unknown, unknown>['deviationBar'],
): boolean {
  if (!record) return false;
  if (record.path === 'corpus') {
    const bar = promotionCorpusBar(riskClass);
    return (
      !(typeof record.cacheHits === 'number' && record.cacheHits > 0) &&
      (!deviationBar ||
        (typeof record.deviationN === 'number' &&
          record.deviationN >= deviationBar.minN &&
          typeof record.deviationAccuracy === 'number' &&
          record.deviationAccuracy >= deviationBar.minAccuracy)) &&
      typeof record.n === 'number' &&
      record.n >= bar.minN &&
      typeof record.actBandPrecision === 'number' &&
      record.actBandPrecision >= bar.minActBandPrecision
    );
  }
  if (record.path === 'override') {
    return (
      riskClass !== 'relax' &&
      !deviationBar &&
      !!record.evidence &&
      record.evidence.trim().length > 0
    );
  }
  return false;
}

/** Reason an enforce judgment must run as shadow, or undefined when it may enforce. */
function enforceDowngradeReason(
  definition: JudgmentDefinition<unknown, unknown>,
  config: ResolvedJudgmentConfig,
  provider: JudgmentProvider,
  key: string,
  model: string,
): string | undefined {
  if (ALIAS_RE.test(model) || ALIAS_RE.test(provider.modelId)) return 'model-alias';
  if (config.model !== provider.modelId) return 'model-mismatch';
  if (provider.capabilities.calibratedProbabilities === false) return 'uncalibrated-provider';
  const settings = config.judgments[definition.id];
  const thresholds = settings?.thresholds[key];
  if (!thresholds || Object.keys(thresholds).length === 0) return 'no-thresholds';
  if (!promotionSatisfies(definition.riskClass, settings.promotion[key], definition.deviationBar)) {
    return 'no-promotion';
  }
  return undefined;
}

/**
 * Reason the runtime would run an `enforce` judgment as `shadow` for this config
 * and provider, or undefined when it may enforce. Used by `ai-sdlc doctor`.
 */
export function judgmentEnforceDowngradeReason(
  definition: JudgmentDefinition<unknown, unknown>,
  config: ResolvedJudgmentConfig,
  provider: JudgmentProvider,
): string | undefined {
  const model = config.model ?? provider.modelId;
  return enforceDowngradeReason(
    definition,
    config,
    provider,
    providerModelKey(provider.name, model),
    model,
  );
}

/** True when a model id is a moving alias rather than an exact version. */
export function isModelAlias(model: string): boolean {
  return ALIAS_RE.test(model);
}

/**
 * Token estimate for a state plus its questions. Code and JSON tokenise denser than
 * prose: a hunk state estimated at under 32000 tokens at 4 characters each was billed at
 * 34928, so the estimate uses 3 and a state that would be rejected after payment is
 * split or not sent (AISDLC-1598).
 */
export function estimateStateTokens(chars: number): number {
  return chars / 3;
}

const inUnit = (n: unknown): boolean =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;

/** Why an answer is not well-formed for its question, or undefined when it is. */
export function answerMismatchReason(
  q: JudgmentQuestion,
  a: JudgmentAnswer | undefined,
): string | undefined {
  if (!a) return 'missing';
  if (a.type !== q.type) return 'wrong-type';
  if (q.type === 'noul') {
    return inUnit((a as { probability: number }).probability) ? undefined : 'probability-range';
  }
  const ans = a as Exclude<JudgmentAnswer, { type: 'noul' }>;
  if (!inUnit(ans.confidence)) return 'confidence-range';
  if (q.type === 'choice') {
    const c = ans as Extract<JudgmentAnswer, { type: 'choice' }>;
    if (!Object.hasOwn(q.options, c.choice)) return 'choice-unknown';
    return !!c.probabilities && Object.values(c.probabilities).every(inUnit)
      ? undefined
      : 'probability-range';
  }
  const sc = ans as Extract<JudgmentAnswer, { type: 'score' }>;
  if (!Number.isInteger(sc.score)) return 'score-not-integer';
  if (sc.score < 0 || sc.score >= q.levels.length) return 'score-out-of-range';
  if (!Array.isArray(sc.probabilities)) return 'probabilities-missing';
  return sc.probabilities.every(inUnit) ? undefined : 'probability-range';
}

/**
 * The provider returns a score as an expected level (for example 1.05), a finite number
 * inside the level range. Round it to the nearest level before the integer check so the
 * answer matches; out-of-range or non-numeric scores are left alone and still fail
 * (AISDLC-1606). Applies to every score-type judgment, not only hunk risk.
 */
export function coerceScoreAnswers(
  questions: Record<string, JudgmentQuestion>,
  answers: Record<string, JudgmentAnswer>,
): Record<string, JudgmentAnswer> {
  const out: Record<string, JudgmentAnswer> = { ...answers };
  for (const [id, q] of Object.entries(questions)) {
    const a = answers[id];
    if (q.type !== 'score' || !a || a.type !== 'score') continue;
    const s = a.score;
    if (typeof s === 'number' && Number.isFinite(s) && !Number.isInteger(s)) {
      const r = Math.round(s);
      if (r >= 0 && r < q.levels.length) out[id] = { ...a, score: r };
    }
  }
  return out;
}

/** True when an answer is well-formed for its question (type, choice, probability ranges). */
export function answerMatches(q: JudgmentQuestion, a: JudgmentAnswer | undefined): boolean {
  return answerMismatchReason(q, a) === undefined;
}

/**
 * Rebuild an answer from the question set, keeping only known fields, so extra ids
 * or fields in a cached entry never reach `compose` or the log.
 */
function normalizeAnswer(q: JudgmentQuestion, a: JudgmentAnswer): JudgmentAnswer {
  if (q.type === 'noul') {
    return { type: 'noul', probability: (a as { probability: number }).probability };
  }
  const ans = a as Exclude<JudgmentAnswer, { type: 'noul' }>;
  if (q.type === 'choice') {
    const c = ans as Extract<JudgmentAnswer, { type: 'choice' }>;
    const probabilities: Record<string, number> = {};
    for (const k of Object.keys(q.options)) {
      if (Object.hasOwn(c.probabilities, k)) probabilities[k] = c.probabilities[k];
    }
    return { type: 'choice', choice: c.choice, probabilities, confidence: c.confidence };
  }
  const sc = ans as Extract<JudgmentAnswer, { type: 'score' }>;
  return {
    type: 'score',
    score: sc.score,
    probabilities: [...sc.probabilities],
    confidence: sc.confidence,
  };
}

/** A finite, non-negative token count, or null when the provider reported nothing usable. */
function tokenCount(n: unknown): number | null {
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(0, n) : null;
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  work.catch(() => undefined);
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Evaluate one judgment. Never throws. `abstain` always means the caller does
 * what it did before the judgment layer existed.
 */
export async function evaluateJudgment<I, D>(
  rawDefinition: JudgmentDefinition<I, D>,
  input: I,
  ctx: EvaluateJudgmentContext,
): Promise<JudgmentOutcome<D>> {
  const now = ctx.now ?? (() => new Date());
  // Read the definition once and re-check the registration safety rules, so an
  // unregistered definition cannot skip them.
  const snap = snapshotJudgmentDefinition(rawDefinition);
  const definition = (
    snap.ok ? snap.definition : ({ id: snap.id, version: 0 } as unknown)
  ) as JudgmentDefinition<I, D>;
  const rec: JudgmentEvaluationRecord = {
    ts: now().toISOString(),
    judgmentId: definition.id,
    version: definition.version,
    consumerLabel: ctx.consumerLabel ?? definition.id,
    questionSetHash: null,
    stateHash: null,
    provider: null,
    providerModelKey: null,
    modelVersion: null,
    mode: 'off',
    answers: null,
    thresholds: null,
    outcome: { kind: 'abstain', reason: 'disabled' },
    latencyMs: null,
    inputTokens: null,
    outputTokens: null,
    called: false,
    costUsd: null,
    cacheHit: false,
    ...(ctx.incumbent !== undefined ? { incumbent: ctx.incumbent } : {}),
    ...(ctx.sourceKind ? { sourceKind: ctx.sourceKind } : {}),
    ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
    ...(ctx.subjectId ? { subjectId: ctx.subjectId } : {}),
  };
  let report: CapabilityReport = 'degraded';

  const finish = async (outcome: JudgmentOutcome<D>): Promise<JudgmentOutcome<D>> => {
    rec.outcome = outcome as JudgmentOutcome<unknown>;
    for (const sink of ctx.sinks ?? []) {
      try {
        await sink.record(rec);
      } catch {
        // a sink failure never changes the result
      }
    }
    if (definition.capabilityId && ctx.onCapabilityOutcome) {
      try {
        ctx.onCapabilityOutcome({
          capabilityId: definition.capabilityId,
          outcome: report,
          ...(report === 'degraded' && outcome.kind === 'abstain'
            ? { reason: outcome.reason }
            : {}),
        });
      } catch {
        // swallowed
      }
    }
    return outcome;
  };
  const abstain = (reason: string): Promise<JudgmentOutcome<D>> => {
    report = 'degraded';
    return finish({ kind: 'abstain', reason });
  };

  try {
    if (!snap.ok) return await abstain('definition-error');
    const { config } = ctx;
    const settings = config.judgments[definition.id];
    const configuredMode: JudgmentMode = settings?.mode ?? config.defaults.mode;
    rec.mode = configuredMode;
    if (!config.provider || configuredMode === 'off') return await abstain('disabled');
    if (definition.precheck) {
      // An excluded input never reaches the provider, in any mode.
      let excluded: string | undefined;
      try {
        excluded = definition.precheck(input);
      } catch {
        return await abstain('definition-error');
      }
      if (excluded) return await abstain(excluded);
    }

    const provider = ctx.getProvider
      ? ctx.getProvider(config.provider)
      : resolveJudgmentProvider(config.provider, config.providerOptions, config.model);
    if (!provider) {
      rec.providerUnavailableReason = 'provider-not-registered';
      return await abstain('disabled');
    }
    let availability: { available: boolean; reason?: string };
    try {
      availability = await provider.isAvailable();
    } catch {
      rec.providerUnavailableReason = 'availability-check-failed';
      return await abstain('disabled');
    }
    if (!availability.available) {
      rec.providerUnavailableReason = cleanReason(availability.reason) ?? 'provider-unavailable';
      return await abstain('disabled');
    }

    const model = config.model ?? provider.modelId;
    const key = providerModelKey(provider.name, model);
    rec.provider = provider.name;
    rec.providerModelKey = key;

    if (!config.egressAllow.includes(definition.egressClass as EgressClass)) {
      // Only the provider's own endpoint can exempt egress; config text cannot.
      if (!isLoopbackUrl(provider.baseUrl)) return await abstain('egress-not-permitted');
    }

    let mode = configuredMode;
    if (configuredMode === 'enforce') {
      let reason = enforceDowngradeReason(definition, config, provider, key, model);
      if (!reason && definition.requiresEnforceGuard) {
        try {
          reason = ctx.enforceGuard
            ? ctx.enforceGuard({ providerModelKey: key, promotion: settings?.promotion[key] })
            : 'enforce-guard-missing';
        } catch {
          reason = 'enforce-guard-error';
        }
      }
      if (reason) {
        mode = 'shadow';
        rec.mode = 'shadow';
        rec.configuredMode = 'enforce';
        rec.downgradeReason = reason;
      }
    }

    let state: JsonValue;
    let questions: ReturnType<typeof definition.questions>;
    try {
      state = redactValue(definition.buildState(input));
      questions = redactValue(
        definition.questions(input) as unknown as JsonValue,
      ) as unknown as typeof questions;
    } catch {
      return await abstain('definition-error');
    }
    rec.questionSetHash = sha256Hex(canonicalJson({ questions, version: definition.version }));
    const stateJson = canonicalJson(state);
    rec.stateHash = sha256Hex(stateJson);
    if (
      estimateStateTokens(stateJson.length + canonicalJson(questions).length) >
      provider.capabilities.maxStateTokens
    ) {
      return await abstain('state-too-large');
    }

    // A definition that can reduce review never reads or writes the answer cache: the
    // cache sits in a directory the code under review can write, so a planted entry
    // would otherwise decide a relaxation with no model call.
    const reducesReview = definition.riskClass === 'relax' || definition.reducesReview === true;
    const cacheable =
      !!ctx.cache &&
      !reducesReview &&
      config.defaults.cache &&
      !ALIAS_RE.test(model) &&
      !ALIAS_RE.test(provider.modelId);
    const cacheKey = cacheable
      ? judgmentCacheKey({
          provider: provider.name,
          model,
          questionSetHash: rec.questionSetHash,
          questions,
          stateHash: rec.stateHash,
        })
      : undefined;

    let response: JudgmentResponse | undefined;
    // Trust boundary: an enforce outcome is never decided by a cache entry, because
    // the key is derivable and the file can be planted by any same-user process. Uses
    // the effective mode (after downgrade); shadow/replay keep reading the cache.
    // Writes continue in every mode. A keyed (HMAC) cache is the escalation path.
    // Fail closed: only an exactly-`shadow` evaluation may read the cache.
    const skipCacheRead = mode !== 'shadow';
    if (mode === 'enforce' && cacheKey) rec.cacheMissReason = 'enforce';
    if (ctx.cache && cacheKey && !skipCacheRead) {
      const hit = ctx.cache.get(cacheKey, (answers) =>
        Object.keys(questions).every((id) => answerMatches(questions[id], answers[id])),
      );
      if (hit && hit.modelVersion === model) {
        const answers: Record<string, JudgmentAnswer> = {};
        for (const id of Object.keys(questions)) {
          answers[id] = normalizeAnswer(questions[id], hit.answers[id]);
        }
        response = {
          answers,
          modelVersion: hit.modelVersion,
          usage: { inputTokens: 0, outputTokens: 0 },
          latencyMs: 0,
        };
        rec.cacheHit = true;
      }
    }
    if (!response) {
      if (ctx.circuit?.isOpen(definition.id, definition.version)) {
        return await abstain('definition-circuit-open');
      }
      try {
        rec.called = true;
        response = await withTimeout(
          provider.evaluate({ state, questions, consumerLabel: rec.consumerLabel }),
          config.defaults.timeoutMs,
        );
      } catch (err) {
        Object.assign(rec, describeProviderError(err));
        return await abstain('provider-error');
      }
      // A billed call is recorded even when its answers turn out unusable.
      rec.inputTokens = tokenCount(response?.usage?.inputTokens);
      rec.outputTokens = tokenCount(response?.usage?.outputTokens);
      rec.costUsd =
        rec.inputTokens === null
          ? null
          : (rec.inputTokens * provider.capabilities.inputCostPer1MTokens) / 1_000_000;
      if (typeof response?.modelVersion === 'string') rec.modelVersion = response.modelVersion;
      // RFC-0050 A2: counts, ids and attribution only. Never throws.
      recordModelCall(
        {
          provider: provider.name,
          model: rec.modelVersion || model,
          tokens: { input: rec.inputTokens ?? 0, output: rec.outputTokens ?? 0 },
          billingPool: 'pay-per-token',
          agentRole: `judgment:${definition.id}`,
          scope: 'framework',
          ...(ctx.taskId ? { taskId: ctx.taskId } : {}),
        },
        { lockWaitMs: USAGE_LOCK_WAIT_MS },
      );
      if (!response || !response.answers) {
        rec.failedQuestionIds = Object.keys(questions);
        rec.failedQuestionReason = 'no-answers';
        ctx.circuit?.record(definition.id, definition.version, false);
        return await abstain('answer-mismatch');
      }
      response.answers = coerceScoreAnswers(questions, response.answers);
      const failedIds = Object.keys(questions).filter(
        (id) => !answerMatches(questions[id], response?.answers[id]),
      );
      if (failedIds.length > 0) {
        rec.failedQuestionIds = failedIds;
        const first = failedIds[0];
        const reason = answerMismatchReason(questions[first], response?.answers[first]);
        if (reason) rec.failedQuestionReason = reason;
        ctx.circuit?.record(definition.id, definition.version, false);
        return await abstain('answer-mismatch');
      }
      ctx.circuit?.record(definition.id, definition.version, true);
      if (ctx.cache && cacheKey && response.modelVersion === model) {
        ctx.cache.put(cacheKey, { modelVersion: response.modelVersion, answers: response.answers });
      }
    }
    if (mode === 'enforce' && response.modelVersion && response.modelVersion !== config.model) {
      mode = 'shadow';
      rec.mode = 'shadow';
      rec.configuredMode = 'enforce';
      rec.downgradeReason = 'model-mismatch';
    }
    rec.answers = response.answers;
    rec.modelVersion = response.modelVersion;
    rec.latencyMs = response.latencyMs;
    rec.inputTokens = tokenCount(response.usage?.inputTokens);
    rec.outputTokens = tokenCount(response.usage?.outputTokens);
    rec.costUsd =
      rec.inputTokens === null
        ? null
        : (rec.inputTokens * provider.capabilities.inputCostPer1MTokens) / 1_000_000;

    if (mode === 'shadow') {
      report = 'shadow';
      return await finish({ kind: 'abstain', reason: 'shadow' });
    }

    const thresholds = settings?.thresholds[key] ?? {};
    rec.thresholds = thresholds;
    const composeCtx: ComposeContext<D> = {
      permissiveAllowed: definition.direction === 'bidirectional' && ctx.sourceKind === 'backlog',
      ...(definition.agrees ? { agrees: definition.agrees.bind(definition) } : {}),
      ...(definition.capabilityId ? { capabilityId: definition.capabilityId } : {}),
    };
    let outcome: JudgmentOutcome<D>;
    try {
      outcome = definition.compose(response.answers, input, thresholds, composeCtx);
    } catch {
      return await abstain('definition-error');
    }
    report = outcome.kind === 'abstain' ? 'degraded' : 'live';
    return await finish(outcome);
  } catch {
    return abstain('definition-error');
  }
}
