import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { settleMessageRequests } from '../hierarchy/message-request.js';
import { createPlannerNotifier } from '../hierarchy/planner-notify.js';
import { resolveDigestConfig } from './decisions-config.js';
import type { DecisionEvent } from './decision-record.js';
import {
  collectDigestEntries,
  digestReportDir,
  digestReviewLine,
  digestStateDir,
  lastDigestDelivery,
  notifyChannel,
  renderDigestHtml,
  reviewDigestEntry,
  runDigestProducer,
  type CliRunner,
  type DigestReport,
  type GateLogRecord,
} from './digest-delivery.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'digest-delivery-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const opened = (id: string, extra: Record<string, unknown> = {}): DecisionEvent =>
  ({
    eventVersion: 'v1',
    type: 'decision-opened',
    ts: '2026-11-01T00:00:00Z',
    decisionId: id,
    source: 'operator',
    scope: 'test',
    summary: `question ${id}`,
    options: [
      { id: 'yes', description: 'do it' },
      { id: 'no', description: 'do not' },
    ],
    ...extra,
  }) as unknown as DecisionEvent;

const answered = (id: string, ts: string, by: string, rationale = 'because'): DecisionEvent =>
  ({
    eventVersion: 'v1',
    type: 'operator-answered',
    ts,
    decisionId: id,
    chosenOptionId: 'yes',
    by,
    rationale,
    surfacingAgent: 'planner-1',
  }) as unknown as DecisionEvent;

/** `n` auto-answers, each at `ts`. */
function autoAnswers(n: number, ts: string): DecisionEvent[] {
  const out: DecisionEvent[] = [];
  for (let i = 0; i < n; i++) {
    const id = `DEC-${String(9000 + i)}`;
    out.push(opened(id), answered(id, ts, 'judgment:jev@jev-1.13.0', 'probability 0.97'));
  }
  return out;
}

function writeConfig(yaml: string): void {
  mkdirSync(join(dir, '.ai-sdlc'), { recursive: true });
  writeFileSync(join(dir, '.ai-sdlc', 'decisions-config.yaml'), yaml);
}

function writeGate(records: GateLogRecord[], day = '2026-11-30'): void {
  const d = join(dir, '.ai-sdlc', 'artifacts', '_question-gate');
  mkdirSync(d, { recursive: true });
  writeFileSync(
    join(d, `log-${day}.jsonl`),
    records.map((r) => JSON.stringify(r)).join('\n') + '\nnot json\n',
  );
}

/** The UTC day of the gate log file a record at `d` lands in. */
const utcDay = (d: Date): string => d.toISOString().slice(0, 10);

describe('lastDigestDelivery', () => {
  it('returns a fresh record, null for a missing file and null for a malformed one', () => {
    expect(lastDigestDelivery(dir)).toBeNull();
    mkdirSync(digestStateDir(dir), { recursive: true });
    const file = join(digestStateDir(dir), 'last-delivery.json');
    writeFileSync(file, '{not json');
    expect(lastDigestDelivery(dir)).toBeNull();
    writeFileSync(file, JSON.stringify({ schema: 2, deliveredAt: 'x' }));
    expect(lastDigestDelivery(dir)).toBeNull();
    const rec = {
      schema: 1,
      deliveredAt: '2026-11-30T10:00:00.000Z',
      entries: 3,
      report: '/r.html',
      channel: 'pane',
    };
    writeFileSync(file, JSON.stringify(rec));
    expect(lastDigestDelivery(dir)).toEqual(rec);
  });
});

describe('resolveDigestConfig', () => {
  it('defaults to 10 entries, 09:00 and the pane channel, and ignores invalid values', () => {
    expect(resolveDigestConfig({})).toEqual({
      minEntries: 10,
      dailyTime: '09:00',
      channel: 'pane',
    });
    expect(
      resolveDigestConfig({
        digest: { minEntries: 0, dailyTime: '25:00', channel: 'x' as never },
      }),
    ).toEqual({ minEntries: 10, dailyTime: '09:00', channel: 'pane' });
    expect(
      resolveDigestConfig({ digest: { minEntries: 3, dailyTime: '17:30', channel: 'notify' } }),
    ).toEqual({ minEntries: 3, dailyTime: '17:30', channel: 'notify' });
  });
});

describe('collectDigestEntries', () => {
  it('lists auto-answers, session-decided records and already-decided denials, never operator answers', () => {
    const events = [
      opened('DEC-0001'),
      answered('DEC-0001', '2026-11-30T01:00:00Z', 'judgment:jev@jev-1.13.0', 'p=0.93'),
      opened('DEC-0002', { contextRef: 'question-gate:q2' }),
      answered('DEC-0002', '2026-11-30T02:00:00Z', 'planner'),
      opened('DEC-0003', { contextRef: 'question-gate:q3' }),
      answered('DEC-0003', '2026-11-30T03:00:00Z', 'operator'),
      opened('DEC-0004'),
      answered('DEC-0004', '2026-11-30T04:00:00Z', 'planner'),
      answered('DEC-0001', '2026-11-20T00:00:00Z', 'judgment:old@m'),
    ];
    const gate: GateLogRecord[] = [
      { ts: '2026-11-30T01:30:00Z', questionId: 'q2', sessionName: 'planner-1' },
      {
        ts: '2026-11-30T05:00:00Z',
        questionId: 'q5',
        role: 'planner',
        questionHead: 'Same as before?',
        check: 'already-decided',
        outcome: 'deny',
        basis: 'DEC-0004',
      },
      { ts: '2026-11-30T06:00:00Z', check: 'already-decided', outcome: 'shadow-would-deny' },
    ];
    const entries = collectDigestEntries(events, gate, '2026-11-29T00:00:00Z');
    expect(entries.map((e) => [e.id, e.kind, e.session, e.basis])).toEqual([
      ['DEC-0001', 'auto-answer', 'planner-1', 'judgment:jev@jev-1.13.0, probability 0.93'],
      ['DEC-0002', 'session-decided', 'planner-1', 'session decided (class a)'],
      ['q:q5', 'already-decided', 'planner', 'already decided by DEC-0004'],
    ]);
    expect(entries[0]).toMatchObject({
      question: 'question DEC-0001',
      chosenOptionId: 'yes',
      chosenDescription: 'do it',
      alternatives: ['no'],
      status: 'pending',
    });
    expect(entries[2]).toMatchObject({ chosenOptionId: 'yes', alternatives: [] });
  });
});

describe('runDigestProducer (fake clock)', () => {
  const at = (h: number, m = 0, day = 30): Date => new Date(2026, 10, day, h, m);

  function produce(now: Date, events: DecisionEvent[], windowResetsAt?: string) {
    const lines: string[] = [];
    const r = runDigestProducer({
      workDir: dir,
      now,
      ...(windowResetsAt ? { windowResetsAt } : {}),
      channels: { pane: (l) => void lines.push(l) },
      events: () => events,
      bin: '/bin/cli-decisions.mjs',
    });
    return { r, lines };
  }

  it('delivers at a window end once N entries built up, with record, mark and report', () => {
    const events = autoAnswers(10, at(6).toISOString());
    // First tick learns the window end; nothing is due before it.
    expect(produce(at(7), events, at(8).toISOString()).lines).toEqual([]);
    const { r, lines } = produce(at(8, 5), events, at(13).toISOString());
    expect(r.reason).toBe('window');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^operator digest: 10 decisions settled without you; review and veto: file:\/\//,
    );
    const rec = lastDigestDelivery(dir)!;
    expect(rec).toMatchObject({ schema: 1, entries: 10, channel: 'pane' });
    expect(rec.deliveredAt).toBe(at(8, 5).toISOString());
    expect(existsSync(rec.report)).toBe(true);
    expect(existsSync(rec.report.replace(/\.html$/, '.json'))).toBe(true);
    const mark = JSON.parse(
      readFileSync(join(dir, '.ai-sdlc', '_decisions', 'last-digest.json'), 'utf8'),
    );
    expect(mark.at).toBe(rec.deliveredAt);
    // Entries before the delivery are not delivered again.
    expect(produce(at(13, 5), events, at(18).toISOString()).lines).toEqual([]);
  });

  it('fewer than N at a window end waits for the daily time, which delivers once', () => {
    writeConfig('digest:\n  dailyTime: "09:30"\n');
    const events = autoAnswers(3, at(5).toISOString());
    produce(at(6), events, at(8).toISOString());
    expect(produce(at(8, 5), events, at(13).toISOString()).lines).toEqual([]);
    expect(produce(at(9, 0), events).lines).toEqual([]);
    const daily = produce(at(9, 30), events);
    expect(daily.r.reason).toBe('daily');
    expect(daily.lines[0]).toMatch(/^operator digest: 3 decisions/);
    const later = [
      ...events,
      ...autoAnswers(1, at(10).toISOString()).map((e) => ({ ...e, decisionId: 'DEC-0100' })),
    ];
    expect(produce(at(11), later).lines).toEqual([]);
  });

  it('delivers nothing when there are no entries', () => {
    produce(at(6), [], at(8).toISOString());
    expect(produce(at(8, 5), [], at(13).toISOString()).r).toEqual({ entries: 0 });
    expect(produce(at(23), []).lines).toEqual([]);
    expect(lastDigestDelivery(dir)).toBeNull();
  });

  it('reads N and the channel from decisions-config and uses the notify channel (recorded fixture)', () => {
    writeConfig('digest:\n  minEntries: 2\n  channel: notify\n');
    const calls: Array<[string, string[]]> = [];
    const notify = notifyChannel((cmd, args) => {
      calls.push([cmd, args]);
      return { status: 0 };
    }, 'linux');
    const events = autoAnswers(2, at(5).toISOString());
    const base = { workDir: dir, events: () => events, channels: { notify } };
    runDigestProducer({ ...base, now: at(6), windowResetsAt: at(8).toISOString() });
    const r = runDigestProducer({ ...base, now: at(8, 1) });
    expect(r.delivered?.channel).toBe('notify');
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe('notify-send');
    expect(calls[0]![1][0]).toBe('ai-sdlc operator digest');
    expect(calls[0]![1][1]).toMatch(/^operator digest: 2 decisions settled without you/);
  });

  it('the pane channel sends the line to the running planner session (recorded fixture)', () => {
    const board = join(dir, 'board');
    mkdirSync(board, { recursive: true });
    writeFileSync(
      join(board, 'hierarchy.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        sessions: [
          {
            role: 'planner',
            name: 'planner',
            tmuxSession: 'planner',
            tmuxWindow: 'planner',
            model: 'opus',
            permissionMode: 'default',
            startedAt: '2026-11-01T00:00:00Z',
            status: 'running',
            paneId: '',
            pid: 1,
            project: 'p',
          },
        ],
      }),
    );
    const sent: Array<[string, string]> = [];
    const pane = createPlannerNotifier(
      board,
      undefined,
      undefined,
      (address, text) => {
        sent.push([address, text]);
        return Promise.resolve();
      },
      () => true,
    );
    const r = runDigestProducer({
      workDir: dir,
      now: at(10),
      events: () => autoAnswers(2, at(5).toISOString()),
      channels: { pane },
    });
    expect(r.delivered?.channel).toBe('pane');
    expect(sent).toHaveLength(1);
    expect(sent[0]![0]).toBe('uds:/tmp/cc-socks/1.sock');
    expect(sent[0]![1]).toMatch(
      /^operator digest: 2 decisions settled without you; review and veto: file:\/\/.*\.html$/,
    );
  });

  it('a failed channel records nothing, removes the report and retries next tick', () => {
    const events = autoAnswers(1, at(5).toISOString());
    const fail = runDigestProducer({
      workDir: dir,
      now: at(10),
      events: () => events,
      channels: {
        pane: () => {
          throw new Error('no running planner');
        },
      },
    });
    expect(fail.error).toBe('no running planner');
    expect(lastDigestDelivery(dir)).toBeNull();
    expect(readdirSync(digestReportDir(dir))).toEqual([]);
    const retry = produce(at(10, 5), events);
    expect(retry.r.reason).toBe('daily');
  });

  it('reads already-decided denials from the gate log files on disk', () => {
    writeGate(
      [
        {
          ts: at(4).toISOString(),
          questionId: 'q1',
          sessionName: 'planner-1',
          questionHead: 'Again?',
          check: 'already-decided',
          outcome: 'deny',
          basis: 'DEC-0001',
        },
      ],
      utcDay(at(4)),
    );
    writeGate([], '2020-01-01');
    const { r, lines } = produce(at(10), [opened('DEC-0001')]);
    expect(r.reason).toBe('daily');
    expect(lines[0]).toMatch(/^operator digest: 1 decision settled/);
  });

  it('refuses a channel that is not wired', () => {
    const r = runDigestProducer({
      workDir: dir,
      now: at(10),
      events: () => autoAnswers(1, at(5).toISOString()),
      channels: {},
    });
    expect(r.error).toMatch(/channel "pane" is not available/);
  });
});

describe('notifyChannel', () => {
  it('uses osascript on macOS and throws on a failed notifier', () => {
    const calls: string[] = [];
    notifyChannel((cmd) => {
      calls.push(cmd);
      return { status: 0 };
    }, 'darwin')('hello');
    expect(calls).toEqual(['osascript']);
    expect(() => notifyChannel(() => ({ status: 1 }), 'linux')('x')).toThrow(/exited 1/);
  });
});

describe('reviewDigestEntry', () => {
  function makeReport(): string {
    const events = [
      opened('DEC-0001'),
      answered('DEC-0001', '2026-11-30T01:00:00Z', 'judgment:jev@jev-1.13.0'),
      opened('DEC-0002', { contextRef: 'question-gate:q2' }),
      answered('DEC-0002', '2026-11-30T02:00:00Z', 'planner'),
    ];
    const gate: GateLogRecord[] = [
      {
        ts: '2026-11-30T05:00:00Z',
        questionId: 'q5',
        sessionName: 'p-planner',
        questionHead: 'Same <as> before?',
        check: 'already-decided',
        outcome: 'deny',
        basis: 'DEC-0002',
      },
    ];
    const report: DigestReport = {
      schema: 1,
      generatedAt: '2026-11-30T08:00:00Z',
      since: '2026-11-29T00:00:00Z',
      reason: 'window',
      bin: '/plugin/bin/cli-decisions.mjs',
      workDir: dir,
      entries: collectDigestEntries(events, gate, '2026-11-29T00:00:00Z'),
    };
    const file = join(digestReportDir(dir), 'r.json');
    mkdirSync(digestReportDir(dir), { recursive: true });
    writeFileSync(file, JSON.stringify(report));
    return file;
  }

  function fakeRun(answers: Record<string, string>, fail: string[] = []) {
    const calls: Array<[string, string[]]> = [];
    const run: CliRunner = (bin, args) => {
      calls.push([bin, args]);
      const sub = args[2]!;
      if (fail.includes(sub)) return { status: 1, stdout: '', stderr: `${sub} refused` };
      if (sub === 'answer') answers[args[3]!] = args[4]!;
      if (sub === 'show') {
        const id = args[3]!;
        return {
          status: 0,
          stdout: JSON.stringify({
            ok: true,
            decision: { status: { answeredOptionId: answers[id] } },
          }),
          stderr: '',
        };
      }
      return { status: 0, stdout: '', stderr: '' };
    };
    return { run, calls };
  }

  const now = new Date('2026-11-30T09:00:00Z');

  it('reverses an auto-answer, confirms it with show and marks it vetoed', () => {
    const file = makeReport();
    const { run, calls } = fakeRun({ 'DEC-0001': 'yes' });
    const e = reviewDigestEntry({
      reportJson: file,
      entryId: 'DEC-0001',
      action: 'reverse',
      run,
      now,
    });
    expect(e.status).toBe('vetoed');
    expect(calls[0]![1]).toEqual([
      '--work-dir',
      dir,
      'answer',
      'DEC-0001',
      'no',
      '--by',
      'operator',
      '--rationale',
      'operator veto',
    ]);
    expect(calls[1]![1].slice(2)).toEqual(['show', 'DEC-0001', '--format', 'json']);
    const saved = JSON.parse(readFileSync(file, 'utf8')) as DigestReport;
    expect(saved.entries.find((x) => x.id === 'DEC-0001')!.status).toBe('vetoed');
    expect(readFileSync(file.replace(/\.json$/, '.html'), 'utf8')).toContain('class="vetoed"');
  });

  it('a check-3 record whose show disagrees is veto-failed, never vetoed', () => {
    const file = makeReport();
    const { run } = fakeRun({});
    const real = run;
    const e = reviewDigestEntry({
      reportJson: file,
      entryId: 'DEC-0002',
      action: 'reverse',
      run: (b, a) => (a[2] === 'answer' ? { status: 0, stdout: '', stderr: '' } : real(b, a)),
      now,
    });
    expect(e.status).toBe('veto-failed');
    expect(e.steps!.at(-1)).toMatchObject({
      ok: false,
      detail: 'expected no, show reports nothing',
    });
    expect(readFileSync(file.replace(/\.json$/, '.html'), 'utf8')).toContain('FAILED');
  });

  it('a failed answer stops at that step and shows it', () => {
    const file = makeReport();
    const { run, calls } = fakeRun({}, ['answer']);
    const e = reviewDigestEntry({
      reportJson: file,
      entryId: 'DEC-0001',
      action: 'reverse',
      run,
      now,
    });
    expect(e.status).toBe('veto-failed');
    expect(e.steps).toEqual([{ step: 'answer DEC-0001 no', ok: false, detail: 'answer refused' }]);
    expect(calls).toHaveLength(1);
  });

  it('refuses an option that is not another option of the decision', () => {
    const file = makeReport();
    const { run, calls } = fakeRun({});
    const e = reviewDigestEntry({
      reportJson: file,
      entryId: 'DEC-0001',
      action: 'reverse',
      optionId: 'yes',
      run,
      now,
    });
    expect(e.status).toBe('veto-failed');
    expect(calls).toHaveLength(0);
  });

  function writeBoard(sessionName: string, role = 'planner'): string {
    const board = join(dir, '.ai-sdlc', 'dispatch');
    mkdirSync(board, { recursive: true });
    writeFileSync(
      join(board, 'hierarchy.json'),
      JSON.stringify({
        schemaVersion: 'v1',
        sessions: [
          {
            role,
            name: sessionName,
            tmuxSession: sessionName,
            tmuxWindow: sessionName,
            model: 'opus',
            permissionMode: 'default',
            startedAt: '2026-11-01T00:00:00Z',
            status: 'running',
            paneId: '',
            pid: 1,
            project: 'p',
          },
        ],
      }),
    );
    return board;
  }

  it('a check-2 reverse leaves the matched decision alone, queues the message for the dispatch module and labels the gate log', () => {
    const file = makeReport();
    const board = writeBoard('p-planner');
    const { run, calls } = fakeRun({});
    const e = reviewDigestEntry({ reportJson: file, entryId: 'q:q5', action: 'reverse', run, now });
    expect(e.status).toBe('vetoed');
    // no cli-decisions call: the matched DEC-0002 is never answered again
    expect(calls).toEqual([]);
    // the queue the tick reports and the dispatch module delivers through $.session.send
    expect(settleMessageRequests(board)).toEqual([
      expect.objectContaining({
        to: 'p-planner',
        text: 'operator veto: DEC-0002 does not answer "Same <as> before?"; ask the operator',
        at: now.toISOString(),
      }),
    ]);
    expect(e.steps![0]).toMatchObject({ step: 'message p-planner', ok: true });
    const log = readFileSync(
      join(dir, '.ai-sdlc', 'artifacts', '_question-gate', 'log-2026-11-30.jsonl'),
      'utf8',
    );
    expect(JSON.parse(log.trim())).toMatchObject({
      questionId: 'q5',
      label: 'veto:not-duplicate',
      basis: 'DEC-0002',
    });
  });

  it('a check-2 reverse for a session not in the roster is veto-failed and queues nothing', () => {
    const file = makeReport();
    const board = writeBoard('p-executor-alpha', 'executor');
    const e = reviewDigestEntry({ reportJson: file, entryId: 'q:q5', action: 'reverse', now });
    expect(e.status).toBe('veto-failed');
    expect(e.steps![0]).toMatchObject({ ok: false });
    expect(e.steps![0]!.detail).toMatch(/refusing to send to 'p-planner'/);
    expect(settleMessageRequests(board)).toEqual([]);
    expect(readFileSync(file.replace(/\.json$/, '.html'), 'utf8')).toContain('FAILED');
  });

  it('a check-2 reverse queues on the board recorded in the report', () => {
    const file = makeReport();
    const board = join(dir, 'other-board');
    mkdirSync(board, { recursive: true });
    writeFileSync(
      join(board, 'hierarchy.json'),
      readFileSync(join(writeBoard('p-planner'), 'hierarchy.json'), 'utf8'),
    );
    const report = JSON.parse(readFileSync(file, 'utf8')) as DigestReport;
    writeFileSync(file, JSON.stringify({ ...report, boardDir: board }));
    const e = reviewDigestEntry({ reportJson: file, entryId: 'q:q5', action: 'reverse', now });
    expect(e.status).toBe('vetoed');
    expect(settleMessageRequests(board)).toHaveLength(1);
  });

  it('OK marks an entry reviewed; the orientation line counts only unreviewed entries', () => {
    expect(digestReviewLine(dir)).toBeNull();
    const file = makeReport();
    writeFileSync(join(digestReportDir(dir), 'broken.json'), '{');
    expect(digestReviewLine(dir)).toBe('3 delivered, none reviewed');
    for (const id of ['DEC-0001', 'DEC-0002', 'q:q5']) {
      const e = reviewDigestEntry({ reportJson: file, entryId: id, action: 'ok', now });
      expect(e).toMatchObject({ status: 'reviewed', reviewedAt: now.toISOString() });
    }
    expect(digestReviewLine(dir)).toBeNull();
  });

  it('throws on an unknown entry', () => {
    const file = makeReport();
    expect(() => reviewDigestEntry({ reportJson: file, entryId: 'DEC-9', action: 'ok' })).toThrow(
      /no entry DEC-9/,
    );
  });
});

describe('renderDigestHtml', () => {
  it('escapes text and gives each entry one copyable command per action', () => {
    const report: DigestReport = {
      schema: 1,
      generatedAt: 'g',
      since: 's',
      reason: 'daily',
      bin: '/b in/cli-decisions.mjs',
      workDir: '/w',
      entries: [
        {
          id: 'DEC-0001',
          kind: 'auto-answer',
          at: 't',
          session: 's',
          question: '<script>x</script>',
          chosenOptionId: 'yes',
          chosenDescription: '',
          basis: 'b',
          decisionId: 'DEC-0001',
          alternatives: ['no'],
          status: 'pending',
        },
      ],
    };
    const html = renderDigestHtml(report, '/r.json');
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(html).toContain(
      `node &#39;/b in/cli-decisions.mjs&#39; --work-dir /w digest-review --report /r.json --entry DEC-0001 --action reverse --option no`,
    );
    expect(html).toContain('--action ok');
  });
});
