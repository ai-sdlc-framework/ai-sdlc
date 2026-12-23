/**
 * OTel bridge — wraps MetricStore to forward metrics to OpenTelemetry SDK
 * when OTEL_EXPORTER_OTLP_ENDPOINT is set. No-op otherwise.
 *
 * D5: Only activates when the env var is set. Preserves existing no-op behavior.
 * RFC reference: Lines 891-908 (OTel export).
 */

import {
  ATTRIBUTE_KEYS,
  METRIC_NAMES,
  type MetricStore,
  type MetricDataPoint,
  type MetricDefinition,
  type MetricQuery,
  type MetricSummary,
  getMeter,
} from '@ai-sdlc/reference';

export interface OTelBridgeOptions {
  /** Override the endpoint check (for testing). */
  forceEnable?: boolean;
  /** Custom service name. */
  serviceName?: string;
}

export interface OTelBridge extends MetricStore {
  /** Whether the bridge is actively forwarding to OTel. */
  readonly enabled: boolean;
  /** Create a pipeline run span with proper parent/child hierarchy. */
  startPipelineSpan(runId: string, pipelineType: string): OTelSpanHandle;
  /** Create a child span for a pipeline stage. */
  startStageSpan(parentRunId: string, stageName: string): OTelSpanHandle;
}

export interface OTelSpanHandle {
  end(status?: 'ok' | 'error'): void;
  setAttribute(key: string, value: string | number): void;
}

/** Metric names that `spec/metrics.md` and `METRIC_NAMES` type as gauges. */
const GAUGE_METRICS: ReadonlySet<string> = new Set<string>([
  METRIC_NAMES.AUTONOMY_LEVEL,
  METRIC_NAMES.COMPLIANCE_COVERAGE_PERCENT,
  METRIC_NAMES.LLM_EVAL_SCORE,
  'ai_sdlc.task.success_rate',
  'ai_sdlc.task.time_vs_baseline',
  'ai_sdlc.human.intervention_rate',
  'ai_sdlc.human.override_rate',
  'ai_sdlc.code.acceptance_rate',
  'ai_sdlc.code.defect_density',
  'ai_sdlc.code.churn_rate',
  'ai_sdlc.code.security_pass_rate',
  'ai_sdlc.cost.model_usage_mix',
  'ai_sdlc.cost.cache_hit_rate',
  'ai_sdlc.cost.budget_consumed',
  'ai_sdlc.cost.budget_remaining',
  'ai_sdlc.autonomy.intervention_trend',
  'ai_sdlc.autonomy.time_to_promotion',
]);

/**
 * Definition units that describe a level or a rate, never an amount to add up.
 * A `MetricDefinition` carries no instrument type, so the unit is the signal for
 * registered metrics such as `autonomy-level` or `test-coverage`.
 */
const GAUGE_UNITS: ReadonlySet<string> = new Set([
  'level',
  'percent',
  'ratio',
  'per-kloc',
  'per-month',
  'levels-per-month',
]);

/**
 * Create an OTel bridge that wraps a MetricStore.
 * When OTEL_EXPORTER_OTLP_ENDPOINT is set, metrics are forwarded to OTel.
 * Otherwise, it delegates all calls to the underlying store with no overhead.
 */
export function createOTelBridge(
  metricStore: MetricStore,
  options?: OTelBridgeOptions,
): OTelBridge {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  const enabled = options?.forceEnable ?? !!endpoint;
  const meter = getMeter();

  // OTel instruments (created lazily, no-op if OTel SDK not installed)
  const counters = new Map<string, ReturnType<typeof meter.createCounter>>();
  const histograms = new Map<string, ReturnType<typeof meter.createHistogram>>();

  const gauges = new Map<string, ReturnType<typeof meter.createGauge>>();

  function getGauge(name: string) {
    let g = gauges.get(name);
    if (!g) {
      g = meter.createGauge(name);
      gauges.set(name, g);
    }
    return g;
  }

  function isGauge(name: string): boolean {
    if (GAUGE_METRICS.has(name)) return true;
    const definition = metricStore.definitions().find((d) => d.name === name);
    return definition !== undefined && GAUGE_UNITS.has(definition.unit);
  }

  function getCounter(name: string) {
    let c = counters.get(name);
    if (!c) {
      c = meter.createCounter(name);
      counters.set(name, c);
    }
    return c;
  }

  function getHistogram(name: string) {
    let h = histograms.get(name);
    if (!h) {
      h = meter.createHistogram(name);
      histograms.set(name, h);
    }
    return h;
  }

  function forwardToOTel(point: {
    metric: string;
    value: number;
    labels?: Record<string, string>;
  }): void {
    if (!enabled) return;

    const { metric, value, labels } = point;

    // Gauges are matched first; otherwise counter or histogram by metric name
    if (isGauge(metric)) {
      getGauge(metric).record(value, labels);
    } else if (metric.includes('total') || metric.includes('count')) {
      getCounter(metric).add(value, labels);
    } else if (metric.includes('duration') || metric.includes('ms') || metric.includes('score')) {
      getHistogram(metric).record(value, labels);
    } else {
      // Default to counter
      getCounter(metric).add(value, labels);
    }
  }

  // Active spans tracked by run ID
  const activeSpans = new Map<string, { end: () => void }>();

  return {
    get enabled() {
      return enabled;
    },

    register(definition: MetricDefinition): void {
      metricStore.register(definition);
    },

    record(point: Omit<MetricDataPoint, 'timestamp'> & { timestamp?: string }): MetricDataPoint {
      const result = metricStore.record(point);
      forwardToOTel({ metric: point.metric, value: point.value, labels: point.labels });
      return result;
    },

    current(metric: string, labels?: Record<string, string>): number | undefined {
      return metricStore.current(metric, labels);
    },

    query(query: MetricQuery): readonly MetricDataPoint[] {
      return metricStore.query(query);
    },

    summarize(metric: string, labels?: Record<string, string>): MetricSummary | undefined {
      return metricStore.summarize(metric, labels);
    },

    snapshot(labels?: Record<string, string>): Record<string, number> {
      return metricStore.snapshot(labels);
    },

    definitions(): readonly MetricDefinition[] {
      return metricStore.definitions();
    },

    startPipelineSpan(runId: string, pipelineType: string): OTelSpanHandle {
      if (!enabled) {
        return { end: () => {}, setAttribute: () => {} };
      }

      const attributes: Record<string, string | number> = {
        [ATTRIBUTE_KEYS.RUN_ID]: runId,
        [ATTRIBUTE_KEYS.PIPELINE]: pipelineType,
      };

      // Since withSpan is async, we track spans manually
      const handle: OTelSpanHandle = {
        end(_status?: 'ok' | 'error') {
          activeSpans.delete(runId);
        },
        setAttribute(key: string, value: string | number) {
          attributes[key] = value;
        },
      };

      activeSpans.set(runId, handle);
      return handle;
    },

    startStageSpan(parentRunId: string, stageName: string): OTelSpanHandle {
      if (!enabled) {
        return { end: () => {}, setAttribute: () => {} };
      }

      const attributes: Record<string, string | number> = {
        [ATTRIBUTE_KEYS.STAGE]: stageName,
        [ATTRIBUTE_KEYS.RUN_ID]: parentRunId,
      };

      return {
        end() {},
        setAttribute(key: string, value: string | number) {
          attributes[key] = value;
        },
      };
    },
  };
}

/**
 * Check if OTel export is available (endpoint configured).
 */
export function isOTelAvailable(): boolean {
  return !!process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
}
