import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildOperatorDigest, renderKpiEpisodesSection } from '../decisions/operator-digest.js';
import { readDecisionEvents } from '../decisions/event-log.js';
import { isLogOnlyAlarm, listDecisions } from '../decisions/projection.js';
import type { GitRunner } from '../decisions/remote-persist.js';
import { noteExecutorLimit, type ExecutorCap } from '../hierarchy/executor-cap.js';
import { readIntervals } from '../hierarchy/interval-log.js';
import { reportMainHealth } from '../hierarchy/reconcile.js';
import {
  boardEventsFor,
  isUnexplained,
  replaceEventsSection,
  SECTION_HEADER,
} from './late-pr-events.js';
import { formatPrAlarms, runPrAlarmTick, type PrAlarmDeps } from './pr-alarms.js';
import type { FlowPr } from './flow.js';

const runner: GitRunner = () => ({ status: 1, stdout: '', stderr: '' });
const at = (hhmm: string): Date => new Date(`2026-12-25T${hhmm}:00Z`);
const BOOT = at('02:52');

let root: string;
let board: string;
let work: string;

const write = (file: string, value: unknown): void => {
  mkdirSync(path.dirname(path.join(board, file)), { recursive: true });
  writeFileSync(path.join(board, file), JSON.stringify(value));
};

const pr = (number: number, task: number, opened: string, over: Partial<FlowPr> = {}): FlowPr => ({
  number,
  headRefName: `ai-sdlc/aisdlc-${task}-x`,
  headRefOid: 'a'.repeat(40),
  createdAt: `2026-12-25T${opened}:00Z`,
  state: 'OPEN',
  statusCheckRollup: [],
  ...over,
});

const deps = (now: Date, listed: FlowPr[], over: Partial<PrAlarmDeps> = {}): PrAlarmDeps => ({
  boardDir: board,
  workDir: work,
  now: () => now,
  runner,
  env: { AI_SDLC_REMOTE_DECISIONS: '0', AI_SDLC_DECISIONS_REMOTE: '0' },
  headVerdict: () => 'present',
  listRuns: () => [],
  bootTime: () => BOOT,
  listed,
  ...over,
});

const tick = (now: Date, listed: FlowPr[], over: Partial<PrAlarmDeps> = {}) => {
  write('pr-snapshot.json', { prs: listed.filter((p) => p.state === 'OPEN') });
  return runPrAlarmTick(deps(now, listed, over));
};

const decisions = () => listDecisions({ workDir: work }).decisions;
const byPr = (n: number) => decisions().find((d) => d.spec.summary.startsWith(`PR #${n} `))!;

const cap = (value: number): ExecutorCap => ({
  max: 3,
  allowance: 1,
  headroom: value,
  cap: value,
  winner: 'load headroom',
});

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'late-pr-'));
  board = path.join(root, 'board');
  work = path.join(root, 'work');
  mkdirSync(board, { recursive: true });
  mkdirSync(path.join(work, '.ai-sdlc'), { recursive: true });
  writeFileSync(
    path.join(work, '.ai-sdlc', 'kpi.yaml'),
    `apiVersion: ai-sdlc.io/v1alpha1
kind: KpiConfig
metadata:
  name: kpi
spec:
  time-to-land: { target: 4.07, window: 1h, owner: operator-dispatch, breachAfter: 1h }
`,
  );
  vi.stubEnv('GITHUB_ACTIONS', '');
  vi.stubEnv('CI', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('boardEventsFor', () => {
  const input = () => ({
    boardDir: board,
    branch: 'ai-sdlc/aisdlc-1733-x',
    openedAt: at('00:03').toISOString(),
    until: at('06:00'),
    bootTime: BOOT,
  });

  it('lists what overlaps the life of the PR and nothing else', () => {
    write('main-health.json', {
      intervals: [
        { from: '2026-12-24T10:00:00Z', to: '2026-12-24T11:00:00Z' },
        { from: '2026-12-24T23:00:00Z', to: '2026-12-25T00:31:00Z' },
        { from: '2026-12-25T07:00:00Z' },
      ],
    });
    noteExecutorLimit(board, cap(0), at('03:30'));
    noteExecutorLimit(board, cap(0), at('04:00'));
    noteExecutorLimit(board, cap(2), at('05:22'));
    write('failed/AISDLC-1733.verdict.json', {
      outcome: 'failed',
      completedAt: '2026-12-25T01:00:00Z',
    });
    write('done/AISDLC-1733.verdict.json', {
      outcome: 'success',
      completedAt: '2026-12-25T01:30:00Z',
    });
    write(`escalations/AISDLC-1733-${at('01:10').getTime()}.json`, {});
    write(`escalations/AISDLC-1733-${Date.parse('2026-12-20T00:00:00Z')}.json`, {});
    appendFileSync(
      path.join(board, 'hold-events.jsonl'),
      [
        { event: 'hold', since: '2026-12-24T01:00:00Z', reason: 'old' },
        { event: 'resume', at: '2026-12-24T02:00:00Z' },
        { event: 'hold', since: '2026-12-25T01:20:00Z', reason: 'canary' },
        { event: 'hold', since: '2026-12-25T01:25:00Z', reason: 'canary again' },
        { event: 'resume', at: '2026-12-25T01:40:00Z' },
      ]
        .map((e) => JSON.stringify(e))
        .join('\n') + '\nnot json\n',
    );

    const events = boardEventsFor(input());
    expect(events.map((e) => [e.kind, e.from.slice(11, 16), e.to?.slice(11, 16)])).toEqual([
      ['main-red', '23:00', '00:31'],
      ['task-verdict', '01:00', '01:00'],
      ['task-verdict', '01:10', '01:10'],
      ['board-hold', '01:20', '01:40'],
      ['restart', '02:52', '02:52'],
      ['executor-limit-0', '03:30', '05:22'],
    ]);
    expect(events.at(-1)?.detail).toBe('limited by load headroom');
  });

  it('lists a hold still set, and no restart from before the PR opened', () => {
    write('.hold', { reason: 'stop', since: '2026-12-25T01:00:00Z', by: 'x' });
    const events = boardEventsFor({ ...input(), bootTime: at('00:00') });
    expect(events).toEqual([{ kind: 'board-hold', from: '2026-12-25T01:00:00Z', detail: 'stop' }]);
  });

  it('is unexplained with no event, or one target period after the last one', () => {
    const e = { kind: 'restart' as const, from: BOOT.toISOString(), to: BOOT.toISOString() };
    expect(isUnexplained([], at('03:00'), 4)).toBe(true);
    expect(isUnexplained([e], at('06:00'), 4)).toBe(false);
    expect(isUnexplained([e], at('07:00'), 4)).toBe(true);
    expect(isUnexplained([{ ...e, to: undefined }], at('23:00'), 4)).toBe(false);
  });

  it('replaces only the events section of a body', () => {
    const body = `a\n${SECTION_HEADER}\n- old\nowner x;`;
    expect(replaceEventsSection(body, `${SECTION_HEADER}\n- new`)).toBe(
      `a\n${SECTION_HEADER}\n- new\nowner x;`,
    );
    expect(replaceEventsSection('a', `${SECTION_HEADER}\n- new`)).toBe(
      `a\n${SECTION_HEADER}\n- new`,
    );
  });
});

describe('interval records', () => {
  it('records the red intervals of main and keeps the routed sha', () => {
    reportMainHealth(board, { status: 'red', sha: 'abc' }, () => undefined);
    reportMainHealth(board, { status: 'red', sha: 'def' });
    reportMainHealth(board, { status: 'unknown' });
    reportMainHealth(board, { status: 'green' });
    const [first, ...rest] = readIntervals(board, 'main-health.json');
    expect(rest).toEqual([]);
    expect(first.to).toBeDefined();
    expect(reportMainHealth(board, { status: 'red', sha: 'def' }).routed).toBeUndefined();
    expect(readIntervals(board, 'main-health.json')).toHaveLength(2);
  });
});

describe('late-pr alarm', () => {
  it('closes itself once with the merge time, and the digest counts it by cause', async () => {
    const open = pr(4019, 1726, '00:14');
    await tick(at('04:19'), [open]);
    expect(byPr(4019).status.lifecycle).toBe('open');

    const merged = { ...open, state: 'MERGED', mergedAt: '2026-12-25T05:31:00Z' };
    const first = await tick(at('05:40'), [merged]);
    const second = await tick(at('05:50'), [merged]);
    expect(first.closed).toHaveLength(1);
    expect(second.closed).toHaveLength(0);
    expect(formatPrAlarms(first).join('\n')).toContain('dismissed');

    const record = byPr(4019);
    expect(record.status.lifecycle).toBe('answered');
    const answers = record.decisionLog.filter((e) => e.type === 'operator-answered');
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ chosenOptionId: 'dismiss' });
    expect(JSON.stringify(answers[0])).toContain('merged at 2026-12-25T05:31:00Z, 5.28h');
    expect(record.spec.body).toContain('- restart at 2026-12-25T02:52:00.000Z');

    const digest = buildOperatorDigest(
      readDecisionEvents({ workDir: work }).events,
      '2026-12-25T00:00:00Z',
      at('06:00'),
    );
    expect(digest.answered).toHaveLength(0);
    expect(digest.selfClosedAlarms).toEqual({ restart: 1 });
    expect(renderKpiEpisodesSection(digest).join('\n')).toContain('restart 1');
  });

  it('routes an unexplained alarm at once, and an explained one only later and once', async () => {
    const bare = await tick(at('05:00'), [pr(1, 1, '00:30')], { bootTime: () => new Date(0) });
    expect(bare.alarms[0].routed).toBe(true);
    expect(byPr(1).status.escalationTier).toBe('operational');
    expect((await tick(at('12:00'), [pr(1, 1, '00:30')])).routed).toHaveLength(0);

    const listed = [pr(2, 2, '00:30')];
    const raised = await tick(at('05:00'), listed);
    expect(raised.alarms[0].routed).toBe(false);
    expect(formatPrAlarms(raised).join('\n')).toContain('no answer needed');
    expect(isLogOnlyAlarm(byPr(2))).toBe(true);
    expect((await tick(at('06:00'), listed)).routed).toHaveLength(0);
    // 4.07h after the 02:52 restart.
    const later = await tick(at('07:00'), listed);
    expect(later.routed.map((r) => r.pr)).toEqual([2]);
    expect(formatPrAlarms(later).join('\n')).toContain('unexplained');
    expect((await tick(at('08:00'), listed)).routed).toHaveLength(0);
    expect(byPr(2).status.escalationTier).toBe('operational');
    expect(byPr(2).status.lifecycle).toBe('open');
  });

  it('marks a draft, and leaves a PR closed unmerged alone', async () => {
    const draft = pr(3, 3, '00:30', { isDraft: true });
    await tick(at('05:00'), [draft]);
    expect(byPr(3).spec.body).toContain('the PR is a draft');
    const closed = await tick(at('09:00'), [{ ...draft, state: 'CLOSED' }]);
    expect(closed.routed).toHaveLength(0);
    expect(closed.closed).toHaveLength(0);
  });

  it('keeps the draft note on routing when the listed entry has no isDraft', async () => {
    write('pr-snapshot.json', { prs: [pr(3, 3, '00:30', { isDraft: true })] });
    // `gh pr list --state all` as the tick reads it asks for no `isDraft`.
    const listed = [pr(3, 3, '00:30')];
    await runPrAlarmTick(deps(at('05:00'), listed));
    const later = await runPrAlarmTick(deps(at('07:00'), listed));
    expect(later.routed.map((r) => r.pr)).toEqual([3]);
    expect(byPr(3).spec.body).toContain('the PR is a draft');
  });

  it('replays 2026-12-25: #4019 closes itself and the other three stay unrouted', async () => {
    write('main-health.json', {
      intervals: [{ from: '2026-12-24T23:50:00Z', to: '2026-12-25T00:31:00Z' }],
    });
    write('failed/AISDLC-1733.verdict.json', {
      outcome: 'failed',
      completedAt: '2026-12-25T01:00:00Z',
    });
    const four = [
      pr(4018, 1724, '00:10'),
      pr(4017, 1728, '00:08'),
      pr(4016, 1733, '00:03', { isDraft: true }),
      pr(4019, 1726, '00:14'),
    ];
    noteExecutorLimit(board, cap(0), at('03:30'));
    const raised = await tick(at('04:19'), four);
    noteExecutorLimit(board, cap(1), at('05:20'));
    noteExecutorLimit(board, cap(0), at('05:21'));
    const after = await tick(at('05:55'), [
      ...four.slice(0, 3),
      { ...four[3], state: 'MERGED', mergedAt: '2026-12-25T05:31:00Z' },
    ]);
    // Still unrouted hours later, while the limit is 0.
    const night = await tick(at('15:00'), four.slice(0, 3));

    expect(raised.alarms.map((a) => a.routed)).toEqual([false, false, false, false]);
    expect(after.closed.map((c) => c.pr)).toEqual([4019]);
    expect([...after.routed, ...night.routed]).toEqual([]);
    expect(decisions().filter((d) => d.status.escalationTier !== undefined)).toEqual([]);
    if (process.env.REPLAY_PRINT) {
      for (const l of [...formatPrAlarms(raised), ...formatPrAlarms(after)]) console.log(l);
      console.log(byPr(4016).spec.body);
    }
  });
});
