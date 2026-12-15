import { describe, expect, it } from 'vitest';

import { forwarderLabel } from './hierarchy/webhook-forwarder.js';
import { trimDashes, watchdogLabel } from './hierarchy/watchdog-job.js';
import { oneLine } from './hierarchy/transcript-recall.js';
import { parseTaskFrontmatter } from './labels/task-file.js';
import { renderGraph } from './knowledge/retrieval/service.js';
import { extractJsonObject } from './review-staged/pipeline.js';
import type { Runner } from './runtime/exec.js';
import {
  fastForwardPush,
  firstPushLease,
  type PushAndPrStepOptions,
} from './steps/11-push-and-pr.js';
import type { HierarchyDeps } from './hierarchy/types.js';

function timed<T>(fn: () => T): { out: T; ms: number } {
  const t = Date.now();
  const out = fn();
  return { out, ms: Date.now() - t };
}

describe('AISDLC-1620 CodeQL alerts', () => {
  it('trims dashes in linear time on a hostile name', () => {
    const hostile = `${'-'.repeat(100_000)}a${'-'.repeat(100_000)}x-`;
    const { out, ms } = timed(() => trimDashes(hostile));
    expect(out.startsWith('a')).toBe(true);
    expect(out.endsWith('x')).toBe(true);
    expect(ms).toBeLessThan(100);
    expect(watchdogLabel(`/tmp/--Proj_Name--`)).toMatch(/\.proj-name-[0-9a-f]{8}$/);
    const deps = { boardDir: '/tmp/--Proj_Name--' } as unknown as HierarchyDeps;
    expect(forwarderLabel(deps)).toMatch(/\.proj-name-[0-9a-f]{8}$/);
  });

  it('extracts fenced JSON without backtracking on whitespace', () => {
    expect(extractJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJsonObject('```\n{"a":2}\n```')).toEqual({ a: 2 });
    const hostile = '```' + ' '.repeat(100_000) + 'x';
    const { ms } = timed(() => extractJsonObject(hostile));
    expect(ms).toBeLessThan(100);
  });

  it('reads an inline list in linear time', () => {
    const ok = parseTaskFrontmatter('---\nid: T-1\nlabels: [a, "b"]\n---\n');
    expect(ok?.labels).toEqual(['a', 'b']);
    const hostile = `---\nlabels: [${' '.repeat(100_000)}x\n---\n`;
    const { ms } = timed(() => parseTaskFrontmatter(hostile));
    expect(ms).toBeLessThan(100);
  });

  it('quotes backslashes and quotes in graph labels', () => {
    const out = renderGraph({ nodes: ['a\\"b\\\\'], edges: [] }, 'dot');
    expect(out).toContain('"a\\\\\\"b\\\\\\\\"');
  });

  it('neutralises every comment close marker', () => {
    const out = oneLine('x --> y --!> z <!-- w <!--', 100);
    expect(out).not.toMatch(/--!?>/);
    expect(out).not.toContain('<!--');
  });

  it('never passes a dash-prefixed branch to git as an option', async () => {
    const calls: string[][] = [];
    const runner: Runner = async (_c, args) => {
      calls.push(args);
      return { stdout: '', stderr: '', code: 0 };
    };
    const opts = {
      branch: '--upload-pack=evil',
      worktreePath: '/w',
      workDir: '/w',
    } as unknown as PushAndPrStepOptions;
    expect(await fastForwardPush(opts, runner)).toEqual({ result: null, remote: null, head: null });
    expect(await firstPushLease(opts, runner)).toEqual({ sha: null, policyNever: false });
    expect(calls).toEqual([]);
  });
});
