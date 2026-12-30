// AISDLC-1969: only a notice that needs action wakes the planner; the others wait and ride along with it.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatOrientation,
  readWaitingNotices,
} from '../../../pipeline-cli/src/hierarchy/orient.ts';
import { writeReceipt } from '../../hooks/hierarchy/executor.ts';
import {
  deliverMessageRequests,
  newDispatchState,
  tellPlanner,
  tick,
} from '../../hooks/hierarchy/dispatch.ts';
import {
  flushNotices,
  foldNotices,
  INFORMATION,
  NOTICE_RESEND_MS,
  NOTICES_FILE,
} from '../../hooks/hierarchy/notices.ts';

const ME = 'proj-operator-dispatch';
let board: string;
let sent: string[];

const run = async (a: { command: string; args: string[] }) => {
  try {
    return { exitCode: 0, stdout: execFileSync(process.execPath, a.args, { encoding: 'utf8' }) };
  } catch {
    return { exitCode: 1, stdout: '' };
  }
};

function host() {
  const p: any = {
    runProcess: run,
    send: async (a: { text: string }) => void sent.push(a.text),
    storeGet: async () => undefined,
    storeSet: async () => undefined,
  };
  const state = {
    ...newDispatchState({ boardDir: board, plannerName: 'planner' }),
    sessionName: ME,
  };
  return {
    p,
    state,
    info: (text: string) => tellPlanner(p, state, text, INFORMATION),
    act: (text: string) => tellPlanner(p, state, text),
    flush: () => flushNotices(p, state, async () => undefined),
  };
}

const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const receipt = async () => {
  later(10);
  await writeReceipt(
    run,
    { boardDir: board },
    'planner',
    `<cross-session-message from="${ME}">x</cross-session-message>`,
    undefined,
  );
  later(10);
};
const box = () => JSON.parse(readFileSync(path.join(board, NOTICES_FILE), 'utf8')).planner;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  board = mkdtempSync(path.join(tmpdir(), 'notice-classes-'));
  sent = [];
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(board, { recursive: true, force: true });
});

describe('information waits for a notice that needs action', () => {
  it('sends nothing for information alone, over several ticks and after 60 minutes', async () => {
    const h = host();
    await h.info('blockers changed:\na');
    await h.info('budget pacer: board held (x)');
    await h.flush();
    await h.flush();
    later(NOTICE_RESEND_MS + 1000);
    await h.flush();
    expect(sent).toEqual([]);
    expect(box().pending).toHaveLength(2);
  });

  it('sends one message at once, action first and all kept information after it', async () => {
    const h = host();
    await h.info('Progress: 1 queued');
    await h.info('budget pacer: board held (x)');
    await h.info('Progress: 2 queued');
    await h.info('budget pacer: lifted "x"');
    await h.act('escalation for AISDLC-1: boom');
    expect(sent).toEqual([
      'escalation for AISDLC-1: boom | information: Progress: 2 queued | budget pacer: lifted "x"',
    ]);
    expect(box().pending).toEqual([]);
    await receipt();
    later(NOTICE_RESEND_MS + 1000);
    await h.flush();
    expect(sent).toHaveLength(1);
  });

  it('sends a notice with no class at once', async () => {
    const h = host();
    await h.act('something new');
    expect(sent).toEqual(['something new']);
    await receipt();
    await deliverMessageRequests(h.p, h.state, [{ id: '1-a', to: 'planner', text: 'unknown' }]);
    expect(sent).toEqual(['something new', 'unknown']);
  });

  it('keeps information that arrives behind an unreceipted message, and never resends it alone', async () => {
    const h = host();
    await h.act('one');
    await h.info('Progress: 1 queued');
    await receipt();
    await h.flush();
    later(NOTICE_RESEND_MS + 1000);
    await h.flush();
    expect(sent).toEqual(['one']);
    expect(box().pending).toHaveLength(1);
    expect(box().inflight).toBeUndefined();
  });

  it('holds an information message request until an action notice carries it', async () => {
    const h = host();
    const request = {
      id: '1-a',
      to: 'planner',
      text: '[watchdog-report 1-a] 1 gap(s)',
      needsAction: false,
    };
    await deliverMessageRequests(h.p, h.state, [request]);
    expect(sent).toEqual([]);
    await h.act('escalation: x');
    expect(sent).toEqual(['escalation: x | information: [watchdog-report 1-a] 1 gap(s)']);
    expect(h.state.messageSent).toEqual({ '1-a': true });
  });

  it('survives a module reload and appears in orient', async () => {
    await host().info('blockers changed:\nAISDLC-9 waits');
    const after = host();
    await after.flush();
    const waiting = readWaitingNotices(board, ['planner', 'planner']);
    expect(waiting).toEqual(['blockers changed:\nAISDLC-9 waits']);
    const lines = formatOrientation({
      status: {
        rows: [],
        board: { queued: 0, inflight: 0, done: 0, failed: 0 },
        scheduler: { state: 'running' },
        webhook: { state: 'down' },
      } as any,
      prs: [],
      decisions: [],
      digestLine: null,
      briefs: [],
      waiting,
    });
    expect(lines).toContain('waiting notices: 1; kept and not sent yet');
    expect(lines).toContain('  blockers changed: AISDLC-9 waits');
    expect(sent).toEqual([]);
    expect(readWaitingNotices(path.join(board, 'none'), ['planner'])).toEqual([]);
  });
});

describe('tick reports carry their class to the planner', () => {
  const ticking = (reports: unknown[]) => {
    const h = host();
    h.p.runProcess = async (a: { command: string; args: string[] }) => {
      if (a.args[0] === '-e') return run(a);
      if (a.args[1] === 'tick') return { exitCode: 0, stdout: JSON.stringify({ reports }) };
      if (a.args[1] === 'status') return { exitCode: 0, stdout: JSON.stringify({ rows: [] }) };
      return { exitCode: 0, stdout: '{}' };
    };
    return h;
  };
  const information = { kind: 'progress', needsAction: false, text: 'Progress: 1 queued' };

  it('sends nothing for an information report', async () => {
    const h = ticking([information]);
    await tick(h.p, h.state);
    expect(sent).toEqual([]);
    expect(box().pending).toHaveLength(1);
  });

  it('sends one message carrying both when a report needs action', async () => {
    const h = ticking([information, { kind: 'progress', needsAction: true, text: 'stall: x' }]);
    await tick(h.p, h.state);
    expect(sent).toEqual(['stall: x | information: Progress: 1 queued']);
  });
});

describe('folding by class', () => {
  it('keeps only the newest unchanged watchdog repeat', () => {
    expect(
      foldNotices([
        { text: '[watchdog-report 1-a] 1 gap(s)', needsAction: false, requestIds: ['1-a'] },
        { text: '[watchdog-report 2-b] 1 gap(s)', needsAction: false, requestIds: ['2-b'] },
      ]),
    ).toEqual([
      { text: '[watchdog-report 2-b] 1 gap(s)', needsAction: false, requestIds: ['1-a', '2-b'] },
    ]);
  });

  it('keeps an action item as action when information folds onto it', () => {
    expect(
      foldNotices([
        { text: 'Progress: 1 queued', requestIds: ['1-a'] },
        { text: 'Progress: 2 queued', needsAction: false, requestIds: ['2-b'] },
      ]),
    ).toEqual([{ text: 'Progress: 2 queued', requestIds: ['1-a', '2-b'] }]);
  });
});

/** Every sender in the sources, matched one for one against this table. */
type Row = [mark: string, needsAction: boolean | 'per line'];

const DISPATCH_SENDERS: Row[] = [
  ['status --json is unusable', true],
  ['escalation for ${taskId}', true],
  ['dispatch ticks are failing', true],
  ['dispatch tick refused', true],
  ['rep.text ?? rep.message', 'per line'],
  ['blockers changed:', false],
  ['reconciler routed a PR to you', true],
  ['dropped a queued reenter', true],
  ['queued reenter(s) found under the old shared store key', true],
  ['from ${sender}: ${c.text}', true],
];

const TICK_SENDERS: Row[] = [
  ['`Brief ${file} is finished', true],
  ['`Progress: ', false],
  ["needsAction: true, kind: 'progress', text });\n    };", true],
  ['hierarchy loop canary passed', false],
  ['hierarchy loop canary started', false],
  ['hierarchy loop canary error', true],
  ['teardown of ${f.name}', true],
  ['needsAction, text });\n      }\n      // AISDLC-1594', 'per line'],
  ['needsAction, text });\n        }\n      } catch', 'per line'],
  ['kpi: planner notice', true],
  ['kpi: request ${l} delivered', false],
  ['kpi: notice ${n.key} reached no channel', true],
  ['${canary.held}: board held', true],
  ['pipeline canary green', false],
  ['text: e }', true],
  ['budget pacer: board held', false],
  ['budget pacer: lifted', false],
  ['skipped GitHub reads', true],
  ['scheduler hook failed', true],
  ["'progress', text });\n    if (text) state.lastUpkeepReport", true],
  ['main passes again', false],
  ['formatStall(s)', true],
  ['`restart ${r.session}', true],
  ['formatDrainStall(', true],
  ['drain-stall closed', false],
  ['text: line }', true],
  ["'webhook-health', ...wh.report", 'per line'],
  ['formatStuckPr(', true],
  ['stuck-pr closed', false],
  ['formatHumanAttentionRow(r)', true],
  ['formatHumanAttentionStall(r)', true],
];

const source = (file: string) => readFileSync(path.resolve(__dirname, '../../..', file), 'utf8');

/** The text of each call that starts with `opener`, up to its closing parenthesis. */
function calls(code: string, opener: RegExp): Array<{ start: number; text: string }> {
  return [...code.matchAll(opener)].map((m) => {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    do {
      if (code[i] === '(') depth++;
      else if (code[i] === ')') depth--;
      i++;
    } while (depth > 0 && i < code.length);
    return { start: m.index, text: code.slice(m.index, i) };
  });
}

/** Each row names exactly one call, each call has exactly one row, and the class agrees. */
function check(code: string, found: Array<{ start: number; text: string }>, table: Row[]) {
  const unmatched = new Set(found);
  for (const [mark, needsAction] of table) {
    // A mark may run past the closing parenthesis, to tell two like calls apart.
    const hits = found.filter((c) =>
      code.slice(c.start, c.start + c.text.length + 80).includes(mark),
    );
    const call = hits.find((c) => unmatched.has(c));
    expect(call, `no sender for ${mark}`).toBeDefined();
    unmatched.delete(call!);
    if (needsAction === 'per line') continue;
    const said = /needsAction: false|\bINFORMATION\b/.test(call!.text)
      ? false
      : /needsAction: true|\bACTION\b/.test(call!.text)
        ? true
        : undefined;
    expect(said, `class of ${mark}`).toBe(needsAction);
  }
  expect([...unmatched].map((c) => c.text)).toEqual([]);
}

describe('every sender to the planner names its class', () => {
  it('in the dispatch module', () => {
    const code = source('ai-sdlc-plugin/hooks/hierarchy/dispatch.ts');
    const found = calls(code, /(?<!function )\btellPlanner\(/g);
    check(code, found, DISPATCH_SENDERS);
  });

  it('in the tick', () => {
    const code = source('pipeline-cli/src/hierarchy/dispatch-loop.ts');
    check(code, calls(code, /\breports\.push\(/g), TICK_SENDERS);
  });
});
