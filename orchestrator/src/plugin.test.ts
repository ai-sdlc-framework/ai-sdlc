/**
 * Orchestrator plugin lifecycle tests.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type {
  OrchestratorPlugin,
  PluginContext,
  BeforeRunEvent,
  AfterRunEvent,
  RunErrorEvent,
} from './plugin.js';
import type { PipelineResult } from './execute.js';

// Mock executePipeline to avoid real adapter/runner setup
vi.mock('./execute.js', () => ({
  executePipeline: vi.fn(),
}));

// Mock loadConfig since status() uses it
vi.mock('./config.js', () => ({
  loadConfig: vi.fn(() => ({ version: '0.1.0', pipeline: {} })),
  loadConfigAsync: vi.fn(),
}));

import { executePipeline } from './execute.js';
import { Orchestrator } from './orchestrator.js';

const mockExecute = vi.mocked(executePipeline);

function makeResult(overrides?: Partial<PipelineResult>): PipelineResult {
  return {
    prUrl: 'https://github.com/org/repo/pull/1',
    filesChanged: ['src/index.ts'],
    promotionEligible: true,
    ...overrides,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => any;

describe('Orchestrator plugins', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExecute.mockResolvedValue(makeResult());
  });

  it('initialize() is called with context during construction', async () => {
    const initFn = vi.fn<AnyFn>();
    const plugin: OrchestratorPlugin = { name: 'test', initialize: initFn };
    const orch = new Orchestrator({ plugins: [plugin] });

    // run() awaits _pluginsInitialized, so trigger it
    await orch.run('1');

    expect(initFn).toHaveBeenCalledOnce();
    const ctx = initFn.mock.calls[0][0] as PluginContext;
    expect(ctx).toHaveProperty('log');
    // No statePath => no store/trackers
    expect(ctx.store).toBeUndefined();
    expect(ctx.costTracker).toBeUndefined();
    expect(ctx.autonomyTracker).toBeUndefined();

    await orch.close();
  });

  it('beforeRun() is called before pipeline execution', async () => {
    const callOrder: string[] = [];
    const beforeFn = vi.fn<AnyFn>(() => {
      callOrder.push('beforeRun');
    });
    const plugin: OrchestratorPlugin = { name: 'test', beforeRun: beforeFn };
    mockExecute.mockImplementation(async () => {
      callOrder.push('execute');
      return makeResult();
    });

    const orch = new Orchestrator({ plugins: [plugin] });
    await orch.run('42');

    expect(beforeFn).toHaveBeenCalledOnce();
    const event = beforeFn.mock.calls[0][0] as BeforeRunEvent;
    expect(event.issueId).toBe('42');
    expect(event.runId).toMatch(/^run-/);
    expect(event.startedAt).toBeTruthy();

    expect(callOrder).toEqual(['beforeRun', 'execute']);
    await orch.close();
  });

  it('afterRun() is called on success with result and duration', async () => {
    const afterFn = vi.fn<AnyFn>();
    const plugin: OrchestratorPlugin = { name: 'test', afterRun: afterFn };
    const result = makeResult();
    mockExecute.mockResolvedValue(result);

    const orch = new Orchestrator({ plugins: [plugin] });
    await orch.run('10');

    expect(afterFn).toHaveBeenCalledOnce();
    const event = afterFn.mock.calls[0][0] as AfterRunEvent;
    expect(event.issueId).toBe('10');
    expect(event.result).toBe(result);
    expect(typeof event.durationMs).toBe('number');
    expect(event.durationMs).toBeGreaterThanOrEqual(0);

    await orch.close();
  });

  it('onError() is called on failure with error and duration', async () => {
    const errorFn = vi.fn<AnyFn>();
    const afterFn = vi.fn<AnyFn>();
    const plugin: OrchestratorPlugin = { name: 'test', onError: errorFn, afterRun: afterFn };
    const boom = new Error('pipeline failed');
    mockExecute.mockRejectedValue(boom);

    const orch = new Orchestrator({ plugins: [plugin] });
    await expect(orch.run('7')).rejects.toThrow('pipeline failed');

    expect(errorFn).toHaveBeenCalledOnce();
    const event = errorFn.mock.calls[0][0] as RunErrorEvent;
    expect(event.issueId).toBe('7');
    expect(event.error).toBe(boom);
    expect(typeof event.durationMs).toBe('number');

    // afterRun should NOT be called on failure
    expect(afterFn).not.toHaveBeenCalled();

    await orch.close();
  });

  it('shutdown() is called on close()', async () => {
    const shutdownFn = vi.fn();
    const plugin: OrchestratorPlugin = { name: 'test', shutdown: shutdownFn };
    const orch = new Orchestrator({ plugins: [plugin] });
    await orch.close();

    expect(shutdownFn).toHaveBeenCalledOnce();
  });

  it('plugin throwing in beforeRun() aborts the run', async () => {
    const plugin: OrchestratorPlugin = {
      name: 'blocker',
      beforeRun: vi.fn(() => {
        throw new Error('blocked by policy');
      }),
    };

    const orch = new Orchestrator({ plugins: [plugin] });
    await expect(orch.run('1')).rejects.toThrow('blocked by policy');

    // executePipeline should never be called
    expect(mockExecute).not.toHaveBeenCalled();

    await orch.close();
  });

  it('multiple plugins are called in registration order', async () => {
    const order: string[] = [];
    const pluginA: OrchestratorPlugin = {
      name: 'plugin-a',
      beforeRun: vi.fn(() => {
        order.push('a');
      }),
    };
    const pluginB: OrchestratorPlugin = {
      name: 'plugin-b',
      beforeRun: vi.fn(() => {
        order.push('b');
      }),
    };

    const orch = new Orchestrator({ plugins: [pluginA, pluginB] });
    await orch.run('1');

    expect(order).toEqual(['a', 'b']);
    await orch.close();
  });

  it('missing hooks are safely skipped', async () => {
    // Plugin with only a name — no hooks implemented
    const minimal: OrchestratorPlugin = { name: 'minimal' };

    const orch = new Orchestrator({ plugins: [minimal] });
    // Should not throw
    const result = await orch.run('1');
    expect(result).toEqual(makeResult());
    await orch.close();
  });
});

/**
 * The published shapes of `AfterRunEvent` and `PipelineResult` (DEC-0679),
 * checked by `tsc` in `pnpm build`. Added fields pass. A removed, renamed or
 * retyped field does not: edit these literals only with a breaking change.
 */
type PublishedPipelineResult = {
  prUrl: string;
  filesChanged: string[];
  promotionEligible: boolean;
};

type PublishedAfterRunEvent = {
  runId: string;
  issueId: string;
  issueNumber?: number;
  result: PublishedPipelineResult;
  durationMs: number;
};

// The key check is needed because a type that lost an optional field is still
// assignable to the published one. On failure the compiler error names the key.
type Keeps<Actual, Published> = [Exclude<keyof Published, keyof Actual>] extends [never]
  ? Actual extends Published
    ? true
    : 'a published field was retyped'
  : Exclude<keyof Published, keyof Actual>;

/**
 * Type-level tests — verify the plugin interfaces compile correctly
 * with representative values and have expected shapes.
 */
describe('Plugin type shapes', () => {
  it('AfterRunEvent and PipelineResult keep every published field', () => {
    const afterRunEvent: Keeps<AfterRunEvent, PublishedAfterRunEvent> = true;
    const pipelineResult: Keeps<PipelineResult, PublishedPipelineResult> = true;
    expect([afterRunEvent, pipelineResult]).toEqual([true, true]);
  });

  it('plugin.ts exports types only', async () => {
    // Loading it also gives coverage an entry for a file with no executable lines.
    expect(Object.keys(await import('./plugin.js'))).toEqual([]);
  });

  it('PluginContext requires only log, all others optional', () => {
    const log = {
      stage: () => {},
      stageEnd: () => {},
      info: () => {},
      error: () => {},
      summary: () => {},
    };
    const ctx: PluginContext = { log };
    expect(ctx.log).toBeDefined();
    expect(ctx.store).toBeUndefined();
    expect(ctx.costTracker).toBeUndefined();
    expect(ctx.autonomyTracker).toBeUndefined();
    expect(ctx.notificationRouter).toBeUndefined();
  });

  it('BeforeRunEvent has required fields', () => {
    const event: BeforeRunEvent = {
      runId: 'run-1',
      issueId: 'ISSUE-42',
      startedAt: '2026-03-17T00:00:00Z',
    };
    expect(event.runId).toBe('run-1');
    expect(event.issueId).toBe('ISSUE-42');
    expect(event.startedAt).toBe('2026-03-17T00:00:00Z');
    expect(event.issueNumber).toBeUndefined();
  });

  it('AfterRunEvent carries result and durationMs', () => {
    const event: AfterRunEvent = {
      runId: 'run-2',
      issueId: 'ISSUE-10',
      result: {
        prUrl: 'https://example.com/pr/1',
        filesChanged: ['a.ts'],
        promotionEligible: true,
      },
      durationMs: 5000,
    };
    expect(event.result.prUrl).toBe('https://example.com/pr/1');
    expect(event.durationMs).toBe(5000);
  });

  it('RunErrorEvent carries error and durationMs', () => {
    const event: RunErrorEvent = {
      runId: 'run-3',
      issueId: 'ISSUE-20',
      error: new Error('boom'),
      durationMs: 3000,
    };
    expect(event.error.message).toBe('boom');
    expect(event.durationMs).toBe(3000);
  });

  it('OrchestratorPlugin requires only name', () => {
    const plugin: OrchestratorPlugin = { name: 'minimal' };
    expect(plugin.name).toBe('minimal');
    expect(plugin.initialize).toBeUndefined();
    expect(plugin.beforeRun).toBeUndefined();
    expect(plugin.afterRun).toBeUndefined();
    expect(plugin.onError).toBeUndefined();
    expect(plugin.shutdown).toBeUndefined();
  });

  it('OrchestratorPlugin hooks accept sync and async signatures', () => {
    const syncPlugin: OrchestratorPlugin = {
      name: 'sync',
      initialize: () => {},
      beforeRun: () => {},
      afterRun: () => {},
      onError: () => {},
      shutdown: () => {},
    };
    expect(syncPlugin.name).toBe('sync');

    const asyncPlugin: OrchestratorPlugin = {
      name: 'async',
      initialize: async () => {},
      beforeRun: async () => {},
      afterRun: async () => {},
      onError: async () => {},
      shutdown: async () => {},
    };
    expect(asyncPlugin.name).toBe('async');
  });

  it('deprecated issueNumber is optional on all event types', () => {
    const before: BeforeRunEvent = { runId: 'r', issueId: 'i', issueNumber: 7, startedAt: '' };
    expect(before.issueNumber).toBe(7);

    const after: AfterRunEvent = {
      runId: 'r',
      issueId: 'i',
      issueNumber: 8,
      result: { prUrl: '', filesChanged: [], promotionEligible: false },
      durationMs: 0,
    };
    expect(after.issueNumber).toBe(8);

    const err: RunErrorEvent = {
      runId: 'r',
      issueId: 'i',
      issueNumber: 9,
      error: new Error('x'),
      durationMs: 0,
    };
    expect(err.issueNumber).toBe(9);
  });
});
