/**
 * AISDLC-1534 — the CLI paths that record a mitigation action and a planner request.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildDecisionsCli } from './decisions.js';
import { appendDecisionEvent, readDecisionEvents } from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const savedArgv = process.argv;
let tmp: string;
let errs: string[];
let outs: string[];

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'cli-dec-kpi-mit-'));
  errs = [];
  outs = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((c) => {
    outs.push(String(c));
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((c) => {
    errs.push(String(c));
    return true;
  });
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`process.exit(${code})`);
  });
  vi.stubEnv('AI_SDLC_DECISION_CATALOG', 'experimental');
  vi.stubEnv('AI_SDLC_DECISIONS_NO_REMOTE_PERSIST', '1');
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      decisionId: 'DEC-0001',
      source: 'ad-hoc',
      scope: 'kpi:time-to-land',
      summary: 'KPI past target',
      body: 'owner operator-dispatch;',
      options: [{ id: 'recovered', description: 'back' }],
      by: 'operator-dispatch',
    }),
    { workDir: tmp },
  );
});
afterEach(() => {
  process.argv = savedArgv;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  removeFixtureDir(tmp);
});

async function run(...args: string[]): Promise<void> {
  process.argv = ['node', 'cli-decisions', '--work-dir', tmp, ...args];
  await buildDecisionsCli().parseAsync();
}
const recorded = () =>
  readDecisionEvents({ workDir: tmp }).events.filter((e) => e.type === 'kpi-mitigation');

describe('kpi-mitigate and kpi-request', () => {
  it('records a reorder action with its PRs', async () => {
    await run(
      'kpi-mitigate',
      'DEC-0001',
      '--action',
      'reorder-repair-queue',
      '--pull',
      '4',
      '--pull',
      '9',
    );
    expect(recorded()[0]).toMatchObject({ kind: 'action', prs: ['#4', '#9'] });
    expect(outs.join('')).toContain('reorder-repair-queue recorded');
  });

  it('prints json', async () => {
    await run(
      'kpi-mitigate',
      'DEC-0001',
      '--action',
      'reorder-repair-queue',
      '--pull',
      '4',
      '--format',
      'json',
    );
    expect(JSON.parse(outs.join(''))).toMatchObject({ ok: true, decisionId: 'DEC-0001' });
  });

  it('refuses an unknown action, a bad id and a rerun without a head', async () => {
    await expect(
      run('kpi-mitigate', 'DEC-0001', '--action', 'pause', '--pull', '4'),
    ).rejects.toThrow();
    await expect(
      run('kpi-mitigate', 'bad', '--action', 'reorder-repair-queue', '--pull', '4'),
    ).rejects.toThrow();
    await expect(
      run('kpi-mitigate', 'DEC-0001', '--action', 'rerun-failed-check', '--pull', '4'),
    ).rejects.toThrow();
    expect(recorded()).toEqual([]);
  });

  it('records a request, and refuses an unknown kind', async () => {
    await run(
      'kpi-request',
      'DEC-0001',
      '--kind',
      'pause',
      '--text',
      'too many reviews',
      '--pull',
      '3',
    );
    expect(recorded()[0]).toMatchObject({ kind: 'request', action: 'pause', prs: ['#3'] });
    await expect(run('kpi-request', 'DEC-0001', '--kind', 'stop', '--text', 'x')).rejects.toThrow();
    await run('kpi-request', 'DEC-0001', '--kind', 'split', '--text', 'x', '--format', 'json');
    expect(JSON.parse(outs.at(-1) ?? '{}')).toMatchObject({ ok: true });
  });
});
