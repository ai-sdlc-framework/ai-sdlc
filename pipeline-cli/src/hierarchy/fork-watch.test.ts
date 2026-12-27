/** The reconciler's watch over fork PRs (AISDLC-1759). */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SENTENCES, renderStatusComment } from '../governance/fork-status.js';
import { VERDICT_CHECK, deriveForkState, watchForkPrs, type ForkFacts } from './fork-watch.js';
import type { CommandRunner } from './types.js';

const HEAD = 'a'.repeat(40);
const open: ForkFacts = {
  state: 'OPEN',
  headSha: HEAD,
  conflict: false,
  approval: 'none',
  rollup: 'none',
};
const gate = (state: string, description = '') => ({ state, description });

describe('deriveForkState', () => {
  it.each([
    [{ ...open, state: 'MERGED' }, null, 'merged'],
    [{ ...open, conflict: true }, null, 'conflict'],
    [{ ...open, approval: 'changes-requested' }, null, 'changes-requested'],
    [{ ...open, gate: gate('failure') }, 'findings', 'findings'],
    [{ ...open, gate: gate('failure') }, 'protected-path', 'protected-path'],
    [{ ...open, gate: gate('error') }, 'review-running', 'blocked-on-us'],
    [{ ...open, gate: gate('pending', 'Waiting') }, null, 'review-running'],
    [{ ...open, gate: gate('pending', 'Not started: limit x') }, null, 'limit-reached'],
    [{ ...open, gate: gate('success'), approval: 'approved' }, null, 'approved'],
    [
      { ...open, gate: gate('success'), approval: 'approved', rollup: 'failure', others: 'failed' },
      null,
      'checks-failed',
    ],
    [
      { ...open, gate: gate('success'), approval: 'approved', rollup: 'failure', others: 'passed' },
      null,
      'approved',
    ],
    [{ ...open, gate: gate('success'), rollup: 'success' }, null, 'waiting-approval'],
    [{ ...open, rollup: 'failure' }, null, 'checks-failed'],
    [{ ...open, gate: gate('success'), rollup: 'failure' }, null, 'waiting-approval'],
    [{ ...open, gate: gate('success'), rollup: 'pending' }, null, 'waiting-approval'],
    [
      { ...open, gate: gate('success'), rollup: 'failure', others: 'failed' },
      null,
      'checks-failed',
    ],
    [
      { ...open, gate: gate('success'), rollup: 'pending', others: 'running' },
      null,
      'checks-running',
    ],
    [{ ...open, rollup: 'pending' }, null, 'checks-running'],
    [open, null, 'checks-running'],
  ] as const)('%o after %s is %s', (facts, prior, expected) => {
    expect(deriveForkState(facts as ForkFacts, prior)).toBe(expected);
  });
});

describe('watchForkPrs', () => {
  let root: string;
  let view: Record<string, unknown>;
  let reviews: object[];
  let gates: object[];
  let comments: { id: number; body: string; login: string; association: string }[];
  let sent: string[];
  let logged: string[];
  let writes: number;

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'fork-watch-'));
    mkdirSync(path.join(root, '.ai-sdlc'));
    writeFileSync(
      path.join(root, '.ai-sdlc', 'agent-role.yaml'),
      'spec:\n  governance:\n    mergeAuthors:\n      - maint\n',
    );
    view = {
      state: 'OPEN',
      headRefOid: HEAD,
      author: { login: 'outsider' },
      statusCheckRollup: [{ name: 'ai-sdlc/pr-ready', status: 'COMPLETED', conclusion: 'SUCCESS' }],
    };
    reviews = [];
    gates = [{ context: 'ai-sdlc/untrusted-pr-gate', state: 'success' }];
    comments = [];
    sent = [];
    logged = [];
    writes = 0;
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const run: CommandRunner = (_cmd, args) => {
    const line = args.join(' ');
    const ok = (rows: object[]) => ({
      status: 0,
      stdout: rows.map((r) => JSON.stringify(r)).join('\n'),
      stderr: '',
    });
    if (args[0] === 'pr') return ok([view]);
    if (line.includes('/reviews')) return ok(reviews);
    if (line.includes('/commits/')) return ok(gates);
    if (args.includes('--paginate')) return ok(comments);
    writes++;
    const body = args.find((a) => a.startsWith('body='))!.slice(5);
    if (args.includes('PATCH')) comments[0]!.body = body;
    else comments.push({ id: 1, body, login: 'maint', association: 'OWNER' });
    return ok([]);
  };

  const watch = (at: string, extra: Partial<Parameters<typeof watchForkPrs>[0]> = {}) =>
    watchForkPrs({
      boardDir: path.join(root, 'board'),
      cwd: root,
      run,
      forks: [{ number: 7 }],
      merged: new Set(),
      complete: true,
      now: new Date(at),
      notifyPlanner: (t) => sent.push(t),
      log: (l) => logged.push(l),
      ...extra,
    });
  const says = (state: keyof typeof SENTENCES) =>
    expect(comments[0]!.body).toContain(SENTENCES[state]);

  it('updates the one comment after an approval and after a merge made elsewhere', () => {
    watch('2026-01-01T00:00:00Z');
    says('waiting-approval');
    reviews = [{ login: 'maint', state: 'APPROVED', commitId: HEAD, submittedAt: '1', id: 1 }];
    watch('2026-01-01T01:00:00Z');
    says('approved');
    view['state'] = 'MERGED';
    watch('2026-01-01T02:00:00Z', { forks: [] });
    says('merged');
    expect(comments).toHaveLength(1);
    watch('2026-01-01T03:00:00Z', { forks: [] });
    expect(writes).toBe(3);
  });

  it('does not count an approved PR with a failed check as waiting on maintainers', () => {
    reviews = [{ login: 'maint', state: 'APPROVED', commitId: HEAD, submittedAt: '1', id: 1 }];
    view['statusCheckRollup'] = [
      { name: 'Build & Test', status: 'COMPLETED', conclusion: 'FAILURE' },
    ];
    watch('2026-01-01T00:00:00Z');
    says('checks-failed');
    watch('2026-01-03T00:00:00Z');
    expect(sent).toEqual([]);
  });

  it('keeps waiting for approval while only the verdict check holds the rollup', () => {
    const done = (name: string, conclusion: string) => ({ name, status: 'COMPLETED', conclusion });
    const checks = [
      done('ai-sdlc/pr-ready', 'FAILURE'),
      done(VERDICT_CHECK, 'FAILURE'),
      done('UCVG: status comment', 'FAILURE'),
      done('Build & Test', 'SUCCESS'),
    ];
    view['statusCheckRollup'] = checks;
    watch('2026-01-01T00:00:00Z');
    says('waiting-approval');
    view['statusCheckRollup'] = [...checks, { name: VERDICT_CHECK, status: 'IN_PROGRESS' }];
    watch('2026-01-01T01:00:00Z');
    says('waiting-approval');
    view['statusCheckRollup'] = [...checks, done('Build & Test', 'FAILURE')];
    watch('2026-01-01T02:00:00Z');
    says('checks-failed');
  });

  it('knows the verdict check by the name the gate workflow gives it', () => {
    const workflow = readFileSync(
      new URL('../../../.github/workflows/ai-sdlc-gate.yml', import.meta.url),
      'utf-8',
    );
    expect(workflow).toContain(`name: ${VERDICT_CHECK}\n`);
  });

  it('reports a merge of this pass and a request for changes', () => {
    reviews = [{ login: 'maint', state: 'CHANGES_REQUESTED', commitId: HEAD, id: 1 }];
    watch('2026-01-01T00:00:00Z');
    says('changes-requested');
    watch('2026-01-01T01:00:00Z', { merged: new Set([7]) });
    says('merged');
  });

  it('keeps the findings list the workflow wrote for this head', () => {
    const body = renderStatusComment({
      state: 'findings',
      headSha: HEAD,
      items: [{ message: 'fix this' }],
    });
    comments = [{ id: 1, body, login: 'github-actions[bot]', association: 'NONE' }];
    gates = [{ context: 'ai-sdlc/untrusted-pr-gate', state: 'failure' }];
    watch('2026-01-01T00:00:00Z');
    expect(comments[0]!.body).toBe(body);
    view['mergeable'] = 'CONFLICTING';
    watch('2026-01-01T01:00:00Z');
    says('conflict');
  });

  it('reports a PR that waited on us for more than 24 hours once per state', () => {
    watch('2026-01-01T00:00:00Z');
    watch('2026-01-02T00:00:00Z');
    expect(sent).toEqual([]);
    watch('2026-01-02T00:00:01Z');
    watch('2026-01-03T00:00:00Z');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('more than 24 hours (waiting-approval)');
    view['mergeable'] = 'CONFLICTING';
    watch('2026-01-09T00:00:00Z');
    expect(sent).toHaveLength(1);
  });

  it('reports a review that waits because a limit was reached, once', () => {
    gates = [
      { context: 'ai-sdlc/untrusted-pr-gate', state: 'pending', description: 'Not started: limit' },
    ];
    watch('2026-01-01T00:00:00Z');
    watch('2026-01-01T01:00:00Z');
    says('limit-reached');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('a limit was reached');
  });

  it('forgets a closed PR, skips an open unlisted one and logs an unreadable one', () => {
    watch('2026-01-01T00:00:00Z');
    watch('2026-01-01T01:00:00Z', { forks: [{ number: 7, isDraft: true }] });
    watch('2026-01-01T02:00:00Z', { forks: [] });
    view['state'] = 'CLOSED';
    watch('2026-01-01T03:00:00Z', { forks: [] });
    expect(writes).toBe(1);
    view = {};
    watch('2026-01-01T04:00:00Z');
    expect(logged.join()).toContain('could not be read');
  });
});
