import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createMetricStore, METRIC_NAMES, STANDARD_METRICS } from '@ai-sdlc/reference';
import { createOTelBridge, isOTelAvailable } from './otel-exporter.js';

/** Every instrument call the bridge makes, as `<kind> <name> <value>`. */
const calls = vi.hoisted(() => [] as string[]);

vi.mock('@ai-sdlc/reference', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ai-sdlc/reference')>();
  const log = (kind: string, name: string) => (value: number) => {
    calls.push(`${kind} ${name} ${value}`);
  };
  return {
    ...actual,
    getMeter: () => ({
      createCounter: (name: string) => ({ add: log('counter', name) }),
      createHistogram: (name: string) => ({ record: log('histogram', name) }),
      createGauge: (name: string) => ({ record: log('gauge', name) }),
    }),
  };
});

describe('otel-exporter', () => {
  let metricStore: ReturnType<typeof createMetricStore>;

  beforeEach(() => {
    metricStore = createMetricStore();
  });

  describe('createOTelBridge (disabled)', () => {
    it('creates a bridge in no-op mode when endpoint not set', () => {
      delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
      const bridge = createOTelBridge(metricStore);
      expect(bridge.enabled).toBe(false);
    });

    it('delegates record to underlying store', () => {
      const bridge = createOTelBridge(metricStore);
      bridge.register({
        name: 'test-metric',
        category: 'task-effectiveness',
        description: 'test',
        unit: 'count',
      });
      const point = bridge.record({ metric: 'test-metric', value: 42 });
      expect(point.value).toBe(42);
      expect(metricStore.current('test-metric')).toBe(42);
    });

    it('delegates query/summarize to underlying store', () => {
      const bridge = createOTelBridge(metricStore);
      bridge.register({
        name: 'm1',
        category: 'task-effectiveness',
        description: '',
        unit: 'count',
      });
      bridge.record({ metric: 'm1', value: 10 });
      bridge.record({ metric: 'm1', value: 20 });

      const results = bridge.query({ metric: 'm1' });
      expect(results.length).toBe(2);

      const summary = bridge.summarize('m1');
      expect(summary).toBeDefined();
      expect(summary!.avg).toBe(15);
    });

    it('delegates snapshot and definitions', () => {
      const bridge = createOTelBridge(metricStore);
      bridge.register({
        name: 'm1',
        category: 'task-effectiveness',
        description: '',
        unit: 'count',
      });
      bridge.record({ metric: 'm1', value: 5 });

      const snap = bridge.snapshot();
      expect(snap['m1']).toBe(5);

      const defs = bridge.definitions();
      expect(defs.length).toBeGreaterThanOrEqual(1);
    });

    it('no-op span handles', () => {
      const bridge = createOTelBridge(metricStore);
      const span = bridge.startPipelineSpan('run-1', 'execute');
      span.setAttribute('key', 'value');
      span.end('ok'); // Should not throw

      const stage = bridge.startStageSpan('run-1', 'code');
      stage.end();
    });
  });

  describe('createOTelBridge (force enabled)', () => {
    it('enables when forceEnable is true', () => {
      const bridge = createOTelBridge(metricStore, { forceEnable: true });
      expect(bridge.enabled).toBe(true);
    });

    it('forwards records to OTel (no-op SDK)', () => {
      const bridge = createOTelBridge(metricStore, { forceEnable: true });
      bridge.register({
        name: 'test-total',
        category: 'task-effectiveness',
        description: '',
        unit: 'count',
      });
      // Should not throw even with no-op OTel SDK
      const point = bridge.record({ metric: 'test-total', value: 1 });
      expect(point.value).toBe(1);
    });

    it('creates span handles when enabled', () => {
      const bridge = createOTelBridge(metricStore, { forceEnable: true });
      const span = bridge.startPipelineSpan('run-1', 'execute');
      span.setAttribute('ai_sdlc.agent', 'code-agent');
      span.end('ok');
    });

    it('creates stage spans', () => {
      const bridge = createOTelBridge(metricStore, { forceEnable: true });
      const span = bridge.startStageSpan('run-1', 'validate');
      span.setAttribute('key', 'value');
      span.end();
    });
  });

  describe('instrument types', () => {
    beforeEach(() => {
      calls.length = 0;
    });

    function emit(metric: string, ...values: number[]): void {
      const bridge = createOTelBridge(metricStore, { forceEnable: true });
      for (const value of values) bridge.record({ metric, value });
    }

    it('exports ai_sdlc.autonomy.level as a gauge, not a running total', () => {
      emit(METRIC_NAMES.AUTONOMY_LEVEL, 2, 1);
      expect(calls).toEqual(['gauge ai_sdlc.autonomy.level 2', 'gauge ai_sdlc.autonomy.level 1']);
    });

    it.each([
      METRIC_NAMES.COMPLIANCE_COVERAGE_PERCENT,
      METRIC_NAMES.LLM_EVAL_SCORE,
      'ai_sdlc.cost.budget_remaining',
    ])('exports %s as a gauge', (metric) => {
      emit(metric, 3);
      expect(calls).toEqual([`gauge ${metric} 3`]);
    });

    it('takes the gauge type from a registered definition unit', () => {
      for (const definition of STANDARD_METRICS) metricStore.register(definition);
      emit('autonomy-level', 3);
      emit('test-coverage', 91);
      emit('total-input-tokens', 10);
      expect(calls).toEqual([
        'gauge autonomy-level 3',
        'gauge test-coverage 91',
        'counter total-input-tokens 10',
      ]);
    });

    it.each([
      [METRIC_NAMES.GATE_PASS_TOTAL, 'counter'],
      [METRIC_NAMES.PROMOTION_TOTAL, 'counter'],
      [METRIC_NAMES.TASK_DURATION_MS, 'histogram'],
      ['quality.score', 'histogram'],
      ['something.else', 'counter'],
    ])('exports %s as a %s', (metric, kind) => {
      emit(metric, 1);
      expect(calls).toEqual([`${kind} ${metric} 1`]);
    });

    it('forwards nothing when disabled', () => {
      createOTelBridge(metricStore, { forceEnable: false }).record({
        metric: METRIC_NAMES.AUTONOMY_LEVEL,
        value: 1,
      });
      expect(calls).toEqual([]);
    });
  });

  describe('isOTelAvailable', () => {
    it('returns false when endpoint not set', () => {
      delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
      expect(isOTelAvailable()).toBe(false);
    });

    it('returns true when endpoint is set', () => {
      process.env.OTEL_EXPORTER_OTLP_ENDPOINT = 'http://localhost:4317';
      expect(isOTelAvailable()).toBe(true);
      delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    });
  });
});
