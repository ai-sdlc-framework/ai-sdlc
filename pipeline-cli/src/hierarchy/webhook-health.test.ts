import { mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runDispatchTick, type LoopDeps } from './dispatch-loop.js';
import { showDecision } from '../cli/decisions.js';
import { appendDecisionEvent, readDecisionEvents } from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { buildOperatorDigest } from '../decisions/operator-digest.js';
import { isClosedLifecycle, listDecisions } from '../decisions/projection.js';
import {
  catalogWebhookEscalation,
  formatWebhookEscalationBody,
  runWebhookHealthTick,
  stallChannelNotifier,
  WEBHOOK_FIX_COMMAND,
} from './webhook-health.js';
import type { HierarchyDeps } from './types.js';
import { webhookHealth, webhookStatus, type WebhookClass, type WebhookHealth } from './webhook.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'whh-'));
});
afterEach(() => removeFixtureDir(dir));

const reading = (cls: WebhookClass, reason = 'no event'): WebhookHealth => ({
  class: cls,
  since: '2026-11-02T12:00:00.000Z',
  reasons: cls === 'healthy' ? [] : [reason],
  signals: {
    receiver: true,
    port: true,
    lastEventAgeMin: 45,
    lastEventAt: '2026-11-02T13:00:00.000Z',
    prActivityWithoutEvent: cls !== 'healthy',
    prActivity: cls !== 'healthy',
    quiet: cls === 'healthy',
    forwarder: 'dead',
    feed: 'gh-forward',
  },
});

describe('webhook health tick (AISDLC-1157)', () => {
  it('drives healthy, degraded, down, healthy: reports on change only, one escalation per episode', async () => {
    const script: WebhookClass[] = [
      'healthy',
      'degraded',
      'degraded',
      'down',
      'down',
      'healthy',
      'healthy',
    ];
    let i = 0;
    const filed: { summary: string; body: string; since: string }[] = [];
    const closed: { id: string | undefined; note: string }[] = [];
    const notices: string[] = [];
    const deps = {
      boardDir: dir,
      now: () => new Date('2026-11-02T12:00:00Z'),
      health: () => reading(script[i++]!),
      escalate: (input: { summary: string; body: string; since: string }) => {
        filed.push(input);
        return 'DEC-0900';
      },
      closeEpisode: (id: string | undefined, note: string) => closed.push({ id, note }),
      notify: (m: string) => notices.push(m),
    };
    const reports = script.map(() => runWebhookHealthTick(deps).report?.text);
    expect(reports.map((r) => r !== undefined)).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
      false,
    ]);
    expect(reports[1]).toMatch(/healthy to degraded/);
    expect(reports[3]).toMatch(/degraded to down/);
    expect(reports[5]).toMatch(/healthy again/);
    expect(filed).toHaveLength(1);
    expect(filed[0]!.body).toContain(WEBHOOK_FIX_COMMAND);
    expect(filed[0]!.body).not.toContain('operator only');
    expect(notices).toHaveLength(1);
    expect(closed).toEqual([{ id: 'DEC-0900', note: expect.stringContaining('recovered') }]);
    // A new episode files a new escalation.
    script.push('down');
    expect(runWebhookHealthTick({ ...deps, health: () => reading('down') }).report).toBeDefined();
    expect(filed).toHaveLength(2);
  });

  it('a failing forwarder gives the planner one line and one escalation per episode (AISDLC-1516)', () => {
    const failing = (): WebhookHealth => {
      const h = reading('down', 'the forwarder keeps failing: HTTP 422 Hook already exists');
      return { ...h, signals: { ...h.signals, forwarderFailing: true } };
    };
    const filed: { summary: string; body: string }[] = [];
    const deps = {
      boardDir: dir,
      now: () => new Date('2026-11-02T12:00:00Z'),
      health: failing,
      escalate: (input: { summary: string; body: string; since: string }) => {
        filed.push(input);
        return 'DEC-0901';
      },
    };
    const reports = [1, 2, 3].map(() => runWebhookHealthTick(deps).report?.text);
    expect(reports[0]).toMatch(/healthy to down/);
    expect(reports[1]).toBeUndefined();
    expect(reports[2]).toBeUndefined();
    expect(filed).toHaveLength(1);
    expect(filed[0]!.summary).toContain('Hook already exists');
  });

  it('does nothing without a reading, and tolerates missing collaborators', () => {
    expect(
      runWebhookHealthTick({ boardDir: dir, now: () => new Date(), health: () => undefined }),
    ).toEqual({});
    const r = runWebhookHealthTick({
      boardDir: dir,
      now: () => new Date('2026-11-02T12:00:00Z'),
      health: () => reading('down'),
    });
    expect(r.report?.text).toMatch(/healthy to down/);
    expect(
      runWebhookHealthTick({
        boardDir: dir,
        now: () => new Date('2026-11-02T12:00:00Z'),
        health: () => reading('healthy'),
      }).report,
    ).toBeDefined();
  });

  it('a restart reading unverified does not close the open episode (AISDLC-1345)', () => {
    const closeEpisode = vi.fn();
    const tick = (h: WebhookHealth) =>
      runWebhookHealthTick({
        boardDir: dir,
        now: () => new Date('2026-11-02T12:30:00Z'),
        health: () => h,
        closeEpisode,
      });
    tick(reading('down'));
    const restarted = reading('healthy');
    delete restarted.signals.lastEventAt;
    restarted.class = 'unverified';
    expect(tick(restarted).report).toBeUndefined();
    // a healthy reading whose newest event predates the episode does not close it either
    const old = reading('healthy');
    old.signals.lastEventAt = '2026-11-02T11:00:00.000Z';
    expect(tick(old).report).toBeUndefined();
    expect(closeEpisode).not.toHaveBeenCalled();
    // an event after the episode start closes it
    expect(tick(reading('healthy')).report).toBeDefined();
    expect(closeEpisode).toHaveBeenCalledTimes(1);
  });

  it('the body names the recorded port, and the default only when none is recorded', () => {
    const withPort = reading('down');
    withPort.signals.receiverPort = 8767;
    const body = formatWebhookEscalationBody(withPort);
    expect(body).toContain('127.0.0.1:8767/');
    expect(body).not.toContain('8765');
    expect(formatWebhookEscalationBody(reading('down'))).toContain('127.0.0.1:8765/');
  });

  it('formats the escalation body and the stall channel notifier', () => {
    expect(formatWebhookEscalationBody(reading('down', 'port dead'))).toContain('port dead');
    const run = vi.fn();
    stallChannelNotifier(dir, run, () => new Date('2026-11-02T12:00:00Z'))('webhook down');
    expect(run).toHaveBeenCalledTimes(1);
    expect(readFileSync(path.join(dir, 'stall-digest.log'), 'utf-8')).toContain('webhook down');
  });

  it('the dispatch tick emits a webhook-health report on class change only', async () => {
    let cls: WebhookClass = 'healthy';
    const base = {
      boardDir: dir,
      now: () => new Date('2026-11-02T12:00:00Z'),
      webhookHealth: { health: () => reading(cls) },
    } as unknown as LoopDeps;
    const kinds = async (): Promise<string[]> =>
      (await runDispatchTick(base)).reports
        .filter((r) => r.kind === 'webhook-health')
        .map((r) => r.text);
    expect(await kinds()).toEqual([]);
    cls = 'degraded';
    expect(await kinds()).toHaveLength(1);
    expect(await kinds()).toEqual([]);
  });

  it('the dispatch tick wakes the planner for degraded and down, not for recovery (AISDLC-1969)', async () => {
    let cls: WebhookClass = 'healthy';
    const base = {
      boardDir: dir,
      now: () => new Date('2026-11-02T12:00:00Z'),
      webhookHealth: { health: () => reading(cls) },
    } as unknown as LoopDeps;
    const classes: boolean[] = [];
    for (const next of ['degraded', 'down', 'healthy'] as const) {
      cls = next;
      const reports = (await runDispatchTick(base)).reports;
      classes.push(...reports.filter((r) => r.kind === 'webhook-health').map((r) => r.needsAction));
    }
    expect(classes).toEqual([true, true, false]);
  });
});

describe('webhook notices name the repository (AISDLC-1349)', () => {
  it('puts the repository in the decision summary and the desktop notice', () => {
    const filed: { summary: string }[] = [];
    const notices: string[] = [];
    runWebhookHealthTick({
      boardDir: dir,
      now: () => new Date('2026-11-02T12:00:00Z'),
      health: () => ({ ...reading('down'), repo: 'o/a' }),
      escalate: (input: { summary: string }) => {
        filed.push(input);
        return 'DEC-0901';
      },
      notify: (m: string) => notices.push(m),
    } as never);
    expect(filed[0]!.summary).toContain('o/a');
    expect(notices[0]).toContain('o/a');
  });
});

describe('webhook escalation dedup (AISDLC-1167)', () => {
  const input = (since: string) => ({
    since,
    class: 'down' as WebhookClass,
    summary: 's',
    body: 'b',
  });
  const open = () =>
    listDecisions({ workDir: dir }).decisions.filter((d) => !isClosedLifecycle(d.status.lifecycle));
  const prev = process.env.AI_SDLC_DECISIONS_NO_REMOTE;
  beforeEach(() => {
    process.env.AI_SDLC_DECISIONS_NO_REMOTE = '1';
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.AI_SDLC_DECISIONS_NO_REMOTE;
    else process.env.AI_SDLC_DECISIONS_NO_REMOTE = prev;
  });

  it('opens no second record while one is open, even with a different episode start', () => {
    const c = catalogWebhookEscalation(dir);
    const a = c.escalate!(input('2026-11-03T01:00:00Z'));
    const b = c.escalate!(input('2026-11-03T02:00:00Z'));
    expect(b).toBe(a);
    expect(open()).toHaveLength(1);
  });

  it('recovery withdraws every open webhook-health record', () => {
    for (const [id, scope] of [
      ['DEC-0001', 'webhook-health:2026-11-03T01:00:00Z'],
      ['DEC-0002', 'webhook-health'],
    ]) {
      appendDecisionEvent(
        makeDecisionOpenedEvent({
          decisionId: id,
          source: 'ad-hoc',
          scope,
          summary: 's',
          body: 'b',
          reversible: true,
          options: [{ id: 'restart-feed', description: 'x' }],
          by: 'operator-dispatch',
        }),
        { workDir: dir },
      );
    }
    expect(open()).toHaveLength(2);
    catalogWebhookEscalation(dir).closeEpisode!(undefined, 'recovered');
    expect(listDecisions({ workDir: dir }).decisions.map((d) => d.status.lifecycle)).toEqual([
      'withdrawn',
      'withdrawn',
    ]);
  });

  it('records recovery as a withdrawal, not an operator answer (AISDLC-1654)', () => {
    const c = catalogWebhookEscalation(dir);
    const id = c.escalate!(input('2026-11-02T11:00:00Z'))!;
    const tick = (cls: WebhookClass) =>
      runWebhookHealthTick({
        boardDir: dir,
        now: () => new Date('2026-11-02T12:00:00Z'),
        health: () => reading(cls),
        ...c,
        escalate: () => id,
      });
    tick('down');
    tick('healthy');

    const shown = showDecision({ projectRoot: dir, decisionId: id });
    expect(shown.found && shown.decision.status.lifecycle).toBe('withdrawn');
    const { events } = readDecisionEvents({ workDir: dir });
    expect(events.filter((e) => e.type === 'operator-answered')).toEqual([]);
    expect(events.filter((e) => e.type === 'decision-withdrawn')).toEqual([
      expect.objectContaining({
        decisionId: id,
        by: 'framework',
        reason: 'webhook health recovered at 2026-11-02T12:00:00.000Z',
      }),
    ]);
    const digest = buildOperatorDigest(events, '2026-01-01T00:00:00Z');
    expect(digest.answered).toEqual([]);
    expect(digest.withdrawn?.map((w) => w.decisionId)).toEqual([id]);
  });
});

describe('a slow probe and a cut-off pass (AISDLC-1762)', () => {
  const START = Date.parse('2026-11-02T12:00:00.000Z');
  const prev = process.env.AI_SDLC_DECISIONS_NO_REMOTE;
  let nowMs = START;
  beforeEach(() => {
    nowMs = START;
    process.env.AI_SDLC_DECISIONS_NO_REMOTE = '1';
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.AI_SDLC_DECISIONS_NO_REMOTE;
    else process.env.AI_SDLC_DECISIONS_NO_REMOTE = prev;
  });

  const open = () =>
    listDecisions({ workDir: dir }).decisions.filter((d) => !isClosedLifecycle(d.status.lifecycle));
  const at = (ms: number): void => {
    nowMs = START + ms * 60_000;
  };
  const event = (minutes: number): void => {
    const f = path.join(dir, 'events', encodeURIComponent('o/a#1@a:pull_request:d') + '.json');
    mkdirSync(path.dirname(f), { recursive: true });
    writeFileSync(f, '{}');
    const t = new Date(START + minutes * 60_000);
    utimesSync(f, t, t);
  };
  const hd = (identity: unknown, over: object = {}): HierarchyDeps => {
    writeFileSync(path.join(dir, 'webhook.json'), JSON.stringify({ pid: 1, port: 9 }));
    return {
      boardDir: dir,
      cwd: dir,
      env: { AI_SDLC_WEBHOOK_SECRET: 'x' },
      log: () => {},
      now: () => new Date(nowMs),
      isAlive: () => true,
      run: () => ({ status: 0, stdout: '', stderr: '' }),
      probeWebhookIdentity: () => identity,
      ...over,
    } as unknown as HierarchyDeps;
  };
  const timeout = { failure: 'timeout' };
  const tick = (health: () => WebhookHealth, c = catalogWebhookEscalation(dir)) =>
    runWebhookHealthTick({ boardDir: dir, now: () => new Date(nowMs), health, ...c });

  it('a probe timeout with a live receiver opens no decision', () => {
    event(-3);
    const h = () => webhookHealth(hd(timeout));
    expect(tick(h).health?.class).toBe('unverified');
    expect(h().signals).toMatchObject({ receiver: true, port: null });
    expect(open()).toEqual([]);
    expect(webhookStatus(hd(timeout))).toMatchObject({ state: 'up' });
  });

  it('a refused connection, a wrong answer, another board and a dead process are down', () => {
    event(-3);
    for (const identity of [
      { failure: 'refused' },
      { failure: 'wrong-answer' },
      { repo: 'o/b', boardDir: '/other' },
    ]) {
      expect(webhookHealth(hd(identity)).class).toBe('down');
    }
    expect(webhookHealth(hd(timeout, { isAlive: () => false })).class).toBe('down');
  });

  it('the default probes tell a timeout, a refusal and a wrong answer apart', () => {
    event(-3);
    const via = (port: object, identity: object): WebhookHealth => {
      let call = 0;
      return webhookHealth(
        hd(undefined, {
          probeWebhookIdentity: undefined,
          run: () => ({ stdout: '', stderr: '', ...(call++ === 0 ? port : identity) }),
        }),
      );
    };
    const ok = { status: 0 };
    expect(via({ status: 2 }, ok).class).toBe('unverified');
    expect(via({ status: null }, ok).class).toBe('unverified');
    expect(via({ status: 1 }, ok).class).toBe('down');
    expect(via(ok, { status: 2 }).class).toBe('unverified');
    expect(via(ok, { status: 1, timedOut: true }).class).toBe('unverified');
    expect(via(ok, { status: 1 }).reasons[0]).toContain('connection refused');
    expect(via(ok, { status: 4 }).reasons[0]).toContain('wrong answer');
    expect(via(ok, { status: 0, stdout: '{}' }).reasons[0]).toContain('wrong answer');
    const thrown = webhookHealth(
      hd(undefined, {
        probeWebhookIdentity: undefined,
        run: () => {
          throw new Error('spawn');
        },
      }),
    );
    expect(thrown.class).toBe('unverified');
  });

  it('timeouts for 10 minutes without a received event are down', () => {
    event(-3);
    const h = () => webhookHealth(hd(timeout));
    expect(h().class).toBe('unverified');
    at(5);
    expect(h().class).toBe('unverified');
    at(10);
    const down = h();
    expect(down.class).toBe('down');
    expect(down.signals.receiver).toBe(false);
    expect(down.reasons[0]).toMatch(/10 min \(timeout\)/);
    expect(webhookStatus(hd(timeout))).toMatchObject({ state: 'off' });
  });

  it('an event, an answer or a gap in the probes restarts the count', () => {
    const h = (identity: unknown = timeout) => webhookHealth(hd(identity)).class;
    event(-3);
    h();
    at(8);
    event(8);
    h();
    at(12);
    expect(h()).toBe('unverified');
    h({ repo: null, boardDir: dir });
    at(19);
    expect(h()).toBe('unverified');
    at(40);
    expect(h()).toBe('unverified');
  });

  it('a pass cut off after the decision is opened is closed by the next healthy pass', () => {
    const c = catalogWebhookEscalation(dir);
    expect(() =>
      tick(() => reading('down'), {
        ...c,
        escalate: (input) => {
          c.escalate!(input);
          throw new Error('cut off');
        },
      }),
    ).toThrow('cut off');
    expect(open()).toHaveLength(1);
    const healthy = reading('healthy');
    healthy.signals.lastEventAt = '2026-11-02T12:05:00.000Z';
    at(6);
    tick(() => healthy, c);
    expect(open()).toEqual([]);
  });

  it('a healthy state file with an open record: a later event withdraws it once', () => {
    const c = catalogWebhookEscalation(dir);
    c.escalate!({
      since: '2026-11-02T12:00:00.000Z',
      class: 'down',
      summary: 's',
      body: 'b',
    });
    const healthy = (lastEventAt: string) => () => {
      const h = reading('healthy');
      h.signals.lastEventAt = lastEventAt;
      return h;
    };
    tick(healthy('2026-11-02T11:59:00.000Z'), c);
    expect(open()).toHaveLength(1);
    const closeStale = vi.fn(c.closeStale!);
    for (let i = 0; i < 4; i++) tick(healthy('2026-11-02T12:01:00.000Z'), { ...c, closeStale });
    expect(open()).toEqual([]);
    // Once to withdraw, once to see the changed catalog; after that the stamp is enough.
    expect(closeStale).toHaveBeenCalledTimes(2);
    const { events } = readDecisionEvents({ workDir: dir });
    expect(events.filter((e) => e.type === 'decision-withdrawn')).toHaveLength(1);
  });
});
