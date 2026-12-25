import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  readLastSend,
  readReceipt,
  receiptStateOf,
} from '../../../pipeline-cli/src/hierarchy/delivery.ts';
import {
  deliverMessageRequests,
  deliverRotateRequests,
  newDispatchState,
  tellPlanner,
  tick,
} from '../../hooks/hierarchy/dispatch.ts';
import { writeReceipt, writeWatchdogReceipt } from '../../hooks/hierarchy/executor.ts';
import {
  dropHeldBlockers,
  flushNotices,
  foldNotices,
  foldedLine,
  NOTICE_RESEND_MS,
  postNotice,
} from '../../hooks/hierarchy/notices.ts';

const ME = 'proj-operator-dispatch';
let board: string;
let sent: Array<{ to: string; text: string }>;
let refuse: boolean;

const run = async (a: { command: string; args: string[] }) => {
  try {
    return { exitCode: 0, stdout: execFileSync(process.execPath, a.args, { encoding: 'utf8' }) };
  } catch {
    return { exitCode: 1, stdout: '' };
  }
};

/** A new ports and state pair over the same board, as a module reload leaves them. */
function host() {
  const p: any = {
    runProcess: run,
    send: async (a: { to: string; text: string }) => {
      if (refuse) return { drop: 'busy' };
      sent.push(a);
      return undefined;
    },
    storeGet: async () => undefined,
    storeSet: async () => undefined,
  };
  const state = {
    ...newDispatchState({ boardDir: board, plannerName: 'planner' }),
    sessionName: ME,
  };
  const record = async () => undefined;
  return {
    p,
    state,
    tell: (text: string) => tellPlanner(p, state, text),
    flush: () => flushNotices(p, state, record),
    post: (to: string, text: string) => postNotice(p, state, record, to, { text }),
  };
}

const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const receipt = async (name: string, raw = 'x') => {
  later(10);
  await writeReceipt(
    run,
    { boardDir: board },
    name,
    `<cross-session-message from="${ME}">${raw}</cross-session-message>`,
    undefined,
  );
  later(10);
};
const textsTo = (to: string) => sent.filter((s) => s.to === to).map((s) => s.text);
const roster = (pid: number) =>
  writeFileSync(
    path.join(board, 'hierarchy.json'),
    JSON.stringify({ sessions: [{ name: 'planner', pid, startedAt: 't', status: 'running' }] }),
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  board = mkdtempSync(path.join(tmpdir(), 'notices-'));
  sent = [];
  refuse = false;
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(board, { recursive: true, force: true });
});

describe('notices are held and folded while one is unreceipted (AISDLC-1682)', () => {
  it('holds later notices on the board across a reload, for that recipient only', async () => {
    const a = host();
    await a.tell('one');
    await a.tell('two');
    await a.tell('three');
    await a.post('executor-alpha', 'other');
    expect(textsTo('planner')).toEqual(['one']);
    expect(textsTo('executor-alpha')).toEqual(['other']);
    await host().flush();
    expect(textsTo('planner')).toEqual(['one']);
    await receipt('planner');
    await host().flush();
    expect(textsTo('planner')).toEqual(['one', 'two | three']);
  });

  it('keeps every distinct fact and replaces only repeats and older values of the same state', async () => {
    const h = host();
    await h.tell('first');
    const lines = [
      'reconciler routed a PR to you: #1',
      'reconciler routed a PR to you: #2',
      'escalation for AISDLC-1: x',
      'operator veto: DEC-1',
      'dispatch ticks are failing (3 in a row): boom',
      'blockers changed:\nold',
      '[watchdog-report 1-a] row r (Row (x)): item i, 5s old, limit 1s (d)',
      '[watchdog-report 2-b] row r (Row (x)): item j, 5s old, limit 1s (d)',
      'escalation for AISDLC-1: x',
      'blockers changed:\nnew',
      '[watchdog-report 3-c] row r (Row (x)): item i, 65s old, limit 1s (d)',
    ];
    for (const line of lines) await h.tell(line);
    await receipt('planner');
    await h.flush();
    const folded = textsTo('planner')[1]!;
    expect(folded).not.toContain('\n');
    expect(folded.startsWith('[watchdog-report 2-b]')).toBe(true);
    expect(folded.split(' | ')).toEqual([
      lines[7],
      lines[10],
      lines[0],
      lines[1],
      lines[3],
      lines[4],
      lines[8],
      'blockers changed:; new',
    ]);
  });

  it('drops a kept watchdog report no open gap refers to, never another line (AISDLC-1711)', async () => {
    const live = (...ids: string[]) =>
      writeFileSync(
        path.join(board, 'watchdog-notices.json'),
        JSON.stringify({ notices: Object.fromEntries(ids.map((id) => [id, { messageId: id }])) }),
      );
    const h = host();
    await h.tell('one');
    live('1-a');
    await h.tell('[watchdog-report 1-a] 1 gap(s) in this report');
    await h.tell('two');
    live('2-b');
    await h.tell('[watchdog-report 2-b] 2 gap(s) in this report');
    await receipt('planner');
    await h.flush();
    expect(textsTo('planner')).toEqual([
      'one',
      '[watchdog-report 2-b] 2 gap(s) in this report | two',
    ]);
    await receipt('planner');
    await h.tell('[watchdog-report 3-c] 1 gap(s) in this report');
    live();
    await h.flush();
    expect(textsTo('planner')).toHaveLength(2);
  });

  it('sends again after 60 minutes without a receipt, including the lost message', async () => {
    const h = host();
    await h.tell('one');
    await h.tell('two');
    later(NOTICE_RESEND_MS - 1000);
    await h.flush();
    expect(textsTo('planner')).toHaveLength(1);
    later(2000);
    await h.flush();
    expect(textsTo('planner')).toEqual(['one', 'one | two']);
  });

  it('sends again at once when the recipient session is replaced', async () => {
    roster(1);
    const h = host();
    await h.tell('one');
    await h.flush();
    expect(textsTo('planner')).toHaveLength(1);
    roster(2);
    await h.flush();
    expect(textsTo('planner')).toEqual(['one', 'one']);
  });

  it('keeps the notices when the send is refused and sends them on the next tick', async () => {
    const h = host();
    refuse = true;
    await h.tell('one\ntwo');
    await h.tell('three');
    expect(sent).toEqual([]);
    refuse = false;
    await h.flush();
    expect(textsTo('planner')).toEqual(['one; two | three']);
  });

  it('gives a recipient that receipts each message every notice at once and unchanged', async () => {
    const h = host();
    for (const text of ['one', 'blockers changed:\na', 'one']) {
      await h.tell(text);
      await receipt('planner');
    }
    expect(textsTo('planner')).toEqual(['one', 'blockers changed:\na', 'one']);
  });

  it('ignores a receipt from another sender', async () => {
    const h = host();
    await h.tell('one');
    later(10);
    mkdirSync(path.join(board, 'handoff'), { recursive: true });
    writeFileSync(
      path.join(board, 'handoff', 'receipt-planner.json'),
      JSON.stringify({ from: 'someone', at: new Date().toISOString() }),
    );
    await h.tell('two');
    expect(textsTo('planner')).toEqual(['one']);
  });

  it('drops a held blockers list once the blockers clear', async () => {
    const h = host();
    await h.tell('one');
    await h.tell('blockers changed:\na');
    await h.tell('two');
    await dropHeldBlockers(h.p, h.state);
    await receipt('planner');
    await h.flush();
    expect(textsTo('planner')).toEqual(['one', 'two']);
  });

  it('settles the delivered marker and the watchdog receipt of every folded id', async () => {
    const h = host();
    const reqs = [
      { id: '1-a', to: 'planner', text: 'operator veto: a' },
      { id: '2-b', to: 'planner', text: '[watchdog-report 2-b] row r (n): item i, 1s old, l' },
      { id: '3-c', to: 'planner', text: '[watchdog-report 3-c] row r (n): item j, 1s old, l' },
      { id: '4-d', to: 'planner', text: '[watchdog-report 4-d] row r (n): item j, 2s old, l' },
    ];
    const marker = (id: string) =>
      existsSync(path.join(board, 'message-requests', `${id}.delivered`));
    await deliverMessageRequests(h.p, h.state, reqs);
    expect(reqs.map((r) => marker(r.id))).toEqual([true, false, false, false]);
    // the next tick reports the held requests again, after a reload
    const again = host();
    await deliverMessageRequests(again.p, again.state, reqs.slice(1));
    await receipt('planner');
    await again.flush();
    expect(reqs.map((r) => marker(r.id))).toEqual([true, true, true, true]);
    const folded = textsTo('planner')[1]!;
    expect(folded.match(/watchdog-report/g)).toHaveLength(2);
    await writeWatchdogReceipt(run, { boardDir: board }, 'planner', folded, undefined);
    for (const id of ['2-b', '4-d']) {
      const file = path.join(board, 'handoff', 'watchdog-receipts', `${id}.json`);
      expect(JSON.parse(readFileSync(file, 'utf8')).id).toBe(id);
    }
  });

  it('sends a queued command at once while a notice is outstanding', async () => {
    const h = host();
    await h.tell('one');
    await deliverMessageRequests(h.p, h.state, [{ id: '1-a', to: 'planner', text: 'reenter 5' }]);
    expect(textsTo('planner')).toEqual(['one', 'reenter 5']);
  });

  it('releases the kept notices on the tick, and sends at once without a board', async () => {
    const h = host();
    await h.tell('one');
    await h.tell('two');
    await receipt('planner');
    h.p.runProcess = async (a: any) =>
      String(a.args[0]).endsWith('cli-hierarchy.mjs')
        ? { exitCode: 1, stdout: '', stderr: 'no' }
        : run(a);
    await tick(h.p, h.state);
    expect(textsTo('planner')).toHaveLength(2);
    expect(textsTo('planner')[1]).toContain('two | dispatch: cli-hierarchy status');

    const bare = host();
    bare.p.runProcess = async () => ({ exitCode: 0, stdout: '' });
    await bare.post('planner', 'x');
    await bare.post('planner', 'y');
    await bare.flush();
    expect(textsTo('planner').slice(2)).toEqual(['x', 'y']);
  });

  it('folds lines without losing request ids', () => {
    expect(
      foldNotices([
        { text: 'a', requestIds: ['1'] },
        { text: 'a', requestIds: ['2'] },
      ]),
    ).toEqual([{ text: 'a', requestIds: ['1', '2'] }]);
    expect(foldedLine([{ text: 'a\r\n  b' }])).toBe('a; b');
  });
});

describe('a receipt written before the send returns (AISDLC-1728)', () => {
  const TO = 'planner';
  const state = () => receiptStateOf(readLastSend(board, TO), readReceipt(board, TO), Date.now());

  const paths: Array<[string, (h: ReturnType<typeof host>) => Promise<unknown>]> = [
    ['a notice', (h) => h.tell('landed #1')],
    [
      'a command line',
      (h) =>
        deliverMessageRequests(h.p, h.state, [
          { id: `${Date.now()}-abc`, to: TO, text: 'enqueue AISDLC-1' },
        ]),
    ],
    [
      'a rotate request',
      (h) => deliverRotateRequests(h.p, h.state, { [TO]: new Date().toISOString() }),
    ],
  ];

  it.each(paths)('counts the receipt of %s, and not for the next send', async (_name, send) => {
    const h = host();
    const deliver = h.p.send;
    let receives = true;
    h.p.send = async (a: { to: string; text: string }) => {
      const result = await deliver(a);
      if (receives) await receipt(TO, a.text);
      later(82);
      return result;
    };

    await send(h);
    expect(state()).toBe('received');

    // The same text again, unanswered: the earlier receipt does not count for it.
    receives = false;
    later(NOTICE_RESEND_MS);
    await send(h);
    expect(state()).toBe('pending');
  });
});
