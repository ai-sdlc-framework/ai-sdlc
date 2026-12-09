import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { isPushed } from './watchdog-notify.js';
import {
  channelMessages,
  formatChannelStatus,
  postWebhook,
  sendChannel,
  sendNotice,
  WEBHOOK_TIMEOUT_MS,
} from './watchdog-channel.js';
import { renderWatchdogPlist, WATCHDOG_WEBHOOK_ENV } from './watchdog-job.js';
import type { ReportRow, WatchdogReport } from './watchdog.js';

const URL_SECRET = 'https://hooks.example.com/services/T000/B000/SECRETTOKEN';
let board: string;
beforeEach(() => {
  board = mkdtempSync(path.join(tmpdir(), 'wd-channel-'));
});
afterEach(() => rmSync(board, { recursive: true, force: true }));

const row = (over: Partial<ReportRow> = {}, gap = true): ReportRow => ({
  id: 'escalation-to-answer',
  name: 'Escalation to answer',
  owner: 'planner, operator',
  outcome: 'escalation',
  repairId: null,
  limitSeconds: 3600,
  limitSource: 'person',
  pending: [{ id: 'A-1.json', since: 'x', ageSeconds: gap ? 4000 : 10, detail: 'A', gap }],
  gaps: gap ? 1 : 0,
  ...over,
});
const report = (
  rows: ReportRow[],
  deliveries: WatchdogReport['deliveries'] = [],
): Pick<WatchdogReport, 'rows' | 'deliveries'> => ({ rows, deliveries });

const mkRun = (fail = false) => {
  const calls: string[][] = [];
  return {
    calls,
    run: (f: string, a: readonly string[]) => {
      calls.push([f, ...a]);
      return { status: fail ? 1 : 0, stdout: '', stderr: '' };
    },
  };
};
const okFetch = (seen: { url?: string; init?: RequestInit; body?: string }[]) =>
  (async (url: string, init: RequestInit) => {
    seen.push({ url, init, body: String(init.body) });
    return { status: 200, ok: true } as Response;
  }) as unknown as typeof fetch;

const at = (min: number) => new Date(Date.UTC(2026, 11, 6, 12, 0, 0) + min * 60000);
const everything = (): string =>
  readdirSync(board)
    .map((f) => readFileSync(path.join(board, f), 'utf8'))
    .join('\n');

describe('escalations are raised each hour', () => {
  it('escalation-to-answer past its limit is pushed to the planner', () => {
    expect(isPushed({ id: 'escalation-to-answer', outcome: 'escalation' }, 'x')).toBe(true);
  });

  it('sends at once, not again inside 60 minutes, then every 60 minutes (injected clock)', async () => {
    const n = mkRun();
    const rep = report([row()]);
    const go = (min: number) =>
      sendChannel(board, rep, { run: n.run, now: at(min), env: {}, plannerRunning: () => true });
    expect((await go(0)).length).toBe(1);
    expect((await go(30)).length).toBe(0);
    expect((await go(59)).length).toBe(0);
    expect((await go(60)).length).toBe(1);
    expect((await go(121)).length).toBe(1);
    expect(n.calls.length).toBe(3);
  });

  it('forgets a closed item so a later one is sent at once', async () => {
    const n = mkRun();
    const d = { run: n.run, env: {}, plannerRunning: () => true };
    await sendChannel(board, report([row()]), { ...d, now: at(0) });
    await sendChannel(board, report([]), { ...d, now: at(5) });
    expect((await sendChannel(board, report([row()]), { ...d, now: at(10) })).length).toBe(1);
  });
});

describe('what is sent', () => {
  it('holder planner, planner not running, or past the limit', () => {
    const held = row({ id: 'pr-held-for-planner', owner: 'planner' }, false);
    expect(channelMessages(report([held]), true).length).toBe(1);
    const waiting = row({}, false);
    expect(channelMessages(report([waiting]), true)).toEqual([]);
    expect(channelMessages(report([waiting]), false).length).toBe(1);
    expect(channelMessages(report([row()]), true)[0]!.text).toContain('not acted on');
  });

  it('an unconfirmed delivery is sent; a pending one is not', () => {
    const d = (state: 'unconfirmed' | 'pending') => ({
      row: 'pr-to-merge',
      item: '7',
      messageId: '1-a',
      sentAt: 's',
      state,
      limitSeconds: 60,
    });
    const msgs = channelMessages(report([], [d('unconfirmed'), d('pending')]), true);
    expect(msgs.length).toBe(1);
    expect(msgs[0]!.text).toContain('unconfirmed');
  });

  it('sends nothing for report or repair outcomes', () => {
    const rows = [row({ outcome: 'report' }), row({ outcome: 'repair' })];
    expect(channelMessages(report(rows), false)).toEqual([]);
  });
});

describe('webhook', () => {
  it('unset: desktop only; set: both carry the same message', async () => {
    const n = mkRun();
    const seen: { url?: string; init?: RequestInit; body?: string }[] = [];
    const d = {
      run: n.run,
      plannerRunning: () => true,
      fetch: okFetch(seen),
      platform: 'linux' as const,
    };
    const r1 = await sendChannel(board, report([row()]), { ...d, now: at(0), env: {} });
    expect(r1[0]).toMatchObject({ desktop: 'sent', webhook: 'unset' });
    expect(seen.length).toBe(0);
    const r2 = await sendChannel(board, report([row()]), {
      ...d,
      now: at(60),
      env: { [WATCHDOG_WEBHOOK_ENV]: URL_SECRET },
    });
    expect(r2[0]).toMatchObject({ desktop: 'sent', webhook: 'sent' });
    const msg = n.calls[1]![2]!;
    expect(JSON.parse(seen[0]!.body!)).toEqual({ text: msg, content: msg });
    expect(seen[0]!.init).toMatchObject({ method: 'POST', redirect: 'manual' });
  });

  it('refuses a non-HTTPS URL without calling fetch', async () => {
    const seen: { url?: string }[] = [];
    const err = await postWebhook('http://hooks.example.com/x', 'm', okFetch(seen));
    expect(err).toBe('the webhook URL is not HTTPS');
    expect(await postWebhook('not a url', 'm', okFetch(seen))).toContain('not a valid URL');
    expect(seen.length).toBe(0);
  });

  it('times out at 10 seconds and refuses a redirect', async () => {
    expect(WEBHOOK_TIMEOUT_MS).toBe(10_000);
    const hang = ((_u: string, init: RequestInit) =>
      new Promise((_res, rej) => {
        init.signal!.addEventListener('abort', () => rej(init.signal!.reason));
      })) as unknown as typeof fetch;
    const err = await postWebhook(URL_SECRET, 'm', hang, 20);
    expect(err).toContain('TimeoutError');
    expect(err).not.toContain('SECRETTOKEN');
    const redirect = (async () => ({ status: 302, ok: false })) as unknown as typeof fetch;
    expect(await postWebhook(URL_SECRET, 'm', redirect)).toContain('redirect');
    const down = (async () => ({ status: 500, ok: false })) as unknown as typeof fetch;
    expect(await postWebhook(URL_SECRET, 'm', down)).toContain('HTTP 500');
    const cause = (async () => {
      throw Object.assign(new Error(`fetch failed ${URL_SECRET}`), {
        cause: { code: 'ECONNRESET' },
      });
    }) as unknown as typeof fetch;
    expect(await postWebhook(URL_SECRET, 'm', cause)).toBe(
      'webhook post to hooks.example.com failed: ECONNRESET',
    );
  });

  it('a failed post is recorded, desktop still fires, status shows it, the URL leaks nowhere', async () => {
    const n = mkRun();
    const bad = (async () => {
      throw new Error(`boom ${URL_SECRET}`);
    }) as unknown as typeof fetch;
    const r = await sendChannel(board, report([row()]), {
      run: n.run,
      now: at(0),
      env: { [WATCHDOG_WEBHOOK_ENV]: URL_SECRET },
      fetch: bad,
      plannerRunning: () => true,
    });
    expect(r[0]).toMatchObject({ desktop: 'sent', webhook: 'failed' });
    expect(n.calls.length).toBe(1);
    expect(formatChannelStatus(board)[0]).toContain('hooks.example.com');
    expect(formatChannelStatus(board)[0]).toContain('last failed send');
    expect(readFileSync(path.join(board, 'watchdog.jsonl'), 'utf8')).toContain(
      '"webhook":"failed"',
    );
    expect(everything()).not.toContain('SECRETTOKEN');
    expect(JSON.stringify(r)).not.toContain('SECRETTOKEN');
  });

  it('a failed desktop notice is recorded and retried on the next run when nothing else went out', async () => {
    const n = mkRun(true);
    const d = { run: n.run, env: {}, plannerRunning: () => true };
    const r = await sendChannel(board, report([row()]), { ...d, now: at(0) });
    expect(r[0]).toMatchObject({ desktop: 'failed' });
    expect(formatChannelStatus(board)[0]).toContain('desktop notification failed');
    expect((await sendChannel(board, report([row()]), { ...d, now: at(1) })).length).toBe(1);
    const throwing = () => {
      throw new Error('no osascript');
    };
    const r2 = await sendChannel(board, report([row()]), { ...d, run: throwing, now: at(2) });
    expect(r2[0]!.error).toContain('no osascript');
  });

  it('formatChannelStatus is empty with no failure', () => {
    expect(formatChannelStatus(board)).toEqual([]);
  });

  it('uses the real roster when no planner probe is injected', async () => {
    const n = mkRun();
    const r = await sendChannel(board, report([row({}, false)]), {
      run: n.run,
      now: at(0),
      env: {},
    });
    expect(r.length).toBe(1); // no roster: no running planner
  });
});

describe('launchd job receives the secret', () => {
  it('puts the URL in the plist environment only when given', () => {
    expect(renderWatchdogPlist('l', ['a'], '/log', '/bin')).not.toContain(WATCHDOG_WEBHOOK_ENV);
    expect(renderWatchdogPlist('l', ['a'], '/log', '/bin', URL_SECRET)).toContain(
      `<key>${WATCHDOG_WEBHOOK_ENV}</key><string>${URL_SECRET}</string>`,
    );
  });
});

describe('sendNotice (AISDLC-1533)', () => {
  it('sends one message to the desktop and the webhook and logs it', async () => {
    const n = mkRun();
    const seen: { url?: string; init?: RequestInit; body?: string }[] = [];
    const ok = await sendNotice(
      board,
      { key: 'kpi-unacknowledged/DEC-1', text: 'episode\nDEC-1 unacknowledged' },
      { run: n.run, now: at(0), env: { [WATCHDOG_WEBHOOK_ENV]: URL_SECRET }, fetch: okFetch(seen) },
    );
    expect(ok).toBe(true);
    expect(n.calls).toHaveLength(1);
    expect(n.calls[0].join(' ')).toContain('episode DEC-1 unacknowledged');
    expect(seen).toHaveLength(1);
    expect(everything()).toContain('kpi-unacknowledged/DEC-1');
    expect(everything()).not.toContain('SECRETTOKEN');
  });

  it('records the failure and returns false when no channel took it', async () => {
    const n = mkRun(true);
    const ok = await sendNotice(
      board,
      { key: 'kpi-reopen/DEC-2', text: 'x' },
      { run: n.run, now: at(0), env: {} },
    );
    expect(ok).toBe(false);
    expect(formatChannelStatus(board)[0]).toContain('kpi-reopen/DEC-2');
  });
});
