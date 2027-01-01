import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  MAX_RESPONSE_BYTES,
  readCallNames,
  type CallName,
  type ReadCallName,
  type CallRequest,
  type CallResponse,
  type ControlClient,
} from '@ai-sdlc/control-contract';
import { open } from './__test-helpers/client.js';
import {
  appendDecision,
  buildKnowledgeIndex,
  createFixture,
  git,
  removeTmpDirs,
  tmpDir,
  writeKnowledge,
  writeLandingRecords,
  writeMemory,
  writeRfcs,
  writeRoster,
  writeTasks,
  type Fixture,
} from './__test-helpers/fixture.js';
import { fakeRunner } from './__test-helpers/run.js';
import { at, reply, RUN_ID, toolCall, writeRun } from './__test-helpers/runs.js';
import { startControlService, type ControlService } from './server.js';

/**
 * A fixture larger than every bound. A call answers with a page or a cut result within its bound,
 * or, where the seam has no cut (one decision or one task is larger than the frame limit), the
 * service refuses with `response-too-large` and sends nothing larger than the limit.
 */
let fx: Fixture;
let service: ControlService;
let client: ControlClient;
let close: () => void;
let rawFrameBytes = 0;

const HUGE = 1_000_000;

beforeAll(async () => {
  fx = createFixture();
  const board = fx.board;
  // 250 runs; one with a transcript of many large entries and 500 long log records.
  const logDir = tmpDir('control-bounds-log-');
  vi.stubEnv('AI_SDLC_LOG_DIR', logDir);
  vi.stubEnv('AI_SDLC_RUNS_DIR', undefined);
  writeRun(fx.home, fx.root, [
    ...Array.from({ length: 12 }, (_, i) => reply(2 + i, 'word '.repeat(20_000))),
    ...toolCall(20, 'big', { command: 'y'.repeat(600_000) }, 'z'.repeat(5_000_000)),
  ]);
  for (let i = 1; i < 250; i++) {
    writeRun(fx.home, fx.root, [], {
      runId: i.toString(16).padStart(32, '0'),
      taskId: `AISDLC-${i}`,
      second: 100 + i,
    });
  }
  const { repoIdFor } = await import('@ai-sdlc/reference/log');
  writeFileSync(
    path.join(logDir, 'pipeline-cli-2026-12-30.jsonl'),
    Array.from({ length: 500 }, () =>
      JSON.stringify({
        ts: at(1),
        level: 'info',
        component: 'pipeline-cli',
        msg: 'word '.repeat(2000),
        traceId: RUN_ID,
        project: repoIdFor(fx.root),
      }),
    ).join('\n') + '\n',
  );
  // More tool servers than one loadout read lists.
  vi.stubEnv('HOME', fx.home);
  vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
  writeFileSync(
    path.join(fx.home, '.claude.json'),
    JSON.stringify({
      mcpServers: Object.fromEntries(
        Array.from({ length: 700 }, (_, i) => [`server-${i}`, { command: 'x' }]),
      ),
    }),
  );
  // More rules than one page of extensions, and one larger than a show returns.
  const rules = path.join(fx.root, '.claude', 'rules');
  mkdirSync(rules, { recursive: true });
  for (let i = 0; i < 250; i++) writeFileSync(path.join(rules, `r${i}.md`), `# ${i}\n`);
  writeFileSync(path.join(rules, 'big.md'), 'word '.repeat(40_000));
  writeRoster(board, 250);
  writeLandingRecords(board, 250);
  writeFileSync(
    path.join(board, 'watchdog-report.json'),
    JSON.stringify({
      schemaVersion: 'v1',
      startedAt: '2026-12-09T12:00:00.000Z',
      rows: [
        {
          id: 'r',
          name: 'r',
          pending: Array.from({ length: 500 }, (_, i) => ({
            id: `p${i}`,
            since: '2026-12-09T00:00:00.000Z',
            ageSeconds: i,
            gap: false,
          })),
          gaps: 0,
        },
      ],
    }),
  );
  for (let i = 2; i <= 130; i++) appendDecision(fx.root, i);
  // One decision whose body alone is larger than the frame limit.
  const { appendDecisionEvent, makeDecisionOpenedEvent } =
    await import('@ai-sdlc/pipeline-cli/decisions');
  appendDecisionEvent(
    makeDecisionOpenedEvent({
      decisionId: 'DEC-0999',
      source: 'ad-hoc',
      scope: 'workspace',
      summary: 'huge',
      body: 'x'.repeat(MAX_RESPONSE_BYTES + 1024),
      options: [{ id: 'a', description: 'A' }],
      recommendedOptionId: 'a',
      recommendationReason: 'test',
      by: 'test',
    } as Parameters<typeof makeDecisionOpenedEvent>[0]),
    { workDir: fx.root },
  );
  writeTasks(fx.root, 250, 'tasks');
  writeFileSync(
    path.join(fx.root, 'backlog', 'tasks', 'AISDLC-HUGE - huge.md'),
    `---\nid: AISDLC-HUGE\ntitle: huge\nstatus: To Do\npriority: high\nlabels: []\ndependencies: []\nnote: ${'x'.repeat(MAX_RESPONSE_BYTES + 1024)}\n---\n`,
  );
  // A failed task whose notes hold 5000 long lines, and 250 unanswered escalations.
  writeFileSync(
    path.join(board, 'failed', 'AISDLC-1.verdict.json'),
    JSON.stringify({
      taskId: 'AISDLC-1',
      outcome: 'failed',
      notes: Array.from({ length: 5000 }, (_, i) => `line ${i} ${'x'.repeat(100)}`).join('\n'),
    }),
  );
  mkdirSync(path.join(board, 'escalations'), { recursive: true });
  for (let i = 1; i <= 250; i++) {
    writeFileSync(
      path.join(board, 'escalations', `AISDLC-${i}-${1_700_000_000_000 + i}.json`),
      JSON.stringify({ taskId: `AISDLC-${i}`, message: i === 1 ? 'x'.repeat(200_000) : 'm' }),
    );
  }
  writeRfcs(fx.root, 250);
  writeFileSync(
    path.join(fx.root, 'spec', 'rfcs', 'RFC-0900-big.md'),
    `---\ntitle: Big\nlifecycle: Draft\n---\n# Big\n\n${'word '.repeat(80_000)}\n`,
  );
  writeMemory(fx.memoryDir, 250);
  writeFileSync(
    path.join(fx.memoryDir, 'big.md'),
    `---\nname: Big\ndescription: large\ntype: project\n---\n${'x'.repeat(300_000)}\n`,
  );
  // Knowledge: a hub related to 250 leaves, every entry matching the query.
  writeKnowledge(fx.root, 1);
  const kdir = path.join(fx.root, '.ai-sdlc', 'knowledge', 'systems');
  for (let i = 0; i < 250; i++) {
    const value = `leaf l${i} about gateways`;
    const fm = {
      id: `l${i}`,
      trunk: 'systems',
      type: 'fact',
      value,
      confidence: 0.7,
      authority: 'inferred',
      scope: 'internal',
      source: `src/l${i}.ts`,
      observed: '2026-10-09',
      decay: 'durable',
      relations: [],
      contentHash: String(i).padStart(16, '0'),
    };
    writeFileSync(path.join(kdir, `l${i}.md`), `---\n${JSON.stringify(fm)}\n---\n\n`);
  }
  const hub = {
    id: 'hub',
    trunk: 'systems',
    type: 'fact',
    value: 'hub about gateways',
    confidence: 0.7,
    authority: 'inferred',
    scope: 'internal',
    source: 'src/hub.ts',
    observed: '2026-10-09',
    decay: 'durable',
    relations: Array.from({ length: 250 }, (_, i) => ({ type: 'depends-on', target: `l${i}` })),
    contentHash: 'ffffffffffffffff',
  };
  writeFileSync(path.join(kdir, 'hub.md'), `---\n${JSON.stringify(hub)}\n---\n\n`);
  buildKnowledgeIndex(fx.root);
  // 250 registered worktrees, each recorded the way git records one.
  const wtRoot = tmpDir('control-many-wt-');
  for (let i = 0; i < 250; i++) {
    const dir = path.join(wtRoot, `w${i}`);
    mkdirSync(dir);
    const rec = path.join(fx.root, '.git', 'worktrees', `w${i}`);
    mkdirSync(rec, { recursive: true });
    // git's own gc prunes a record whose gitdir target is missing; give it a real one.
    writeFileSync(path.join(dir, '.git'), `gitdir: ${rec}\n`);
    writeFileSync(path.join(rec, 'gitdir'), `${path.join(dir, '.git')}\n`);
    writeFileSync(path.join(rec, 'HEAD'), `ref: refs/heads/b${i}\n`);
  }
  // 1200 changed files and one file with a 2 MiB diff in the real worktree.
  for (let i = 0; i < 1200; i++) writeFileSync(path.join(fx.worktree, `f${i}.txt`), `${i}\n`);
  writeFileSync(path.join(fx.worktree, 'big.txt'), 'y'.repeat(2 * 1024 * 1024));
  git(fx.worktree, 'add', '.');
  git(fx.worktree, 'commit', '-q', '-m', 'many');

  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
    run: fakeRunner({ sessions: [], paneLines: 1000 }).run,
  });
  const o = await open(service);
  o.ws.on('message', (d) => {
    rawFrameBytes = Math.max(rawFrameBytes, Buffer.byteLength(d.toString()));
  });
  client = o.client;
  close = () => o.ws.close();
  await client.connect();
}, 120_000);

afterAll(async () => {
  close();
  await service.close();
  removeTmpDirs();
  vi.unstubAllEnvs();
});

interface Case<N extends CallName> {
  request: CallRequest<N>;
  /** Asserts the answer is within the bound of the call. */
  within(res: CallResponse<N>): void;
}

const roster = () => 'ai-sdlc-executor-aisdlc-1';

/** Every call has a bound case; the type makes a missing one a compile error. */
const cases: { [N in ReadCallName]: Case<N> } = {
  meta: { request: {}, within: (r) => expect(JSON.stringify(r).length).toBeLessThan(1024) },
  'transcripts.read': {
    request: {},
    within: (r) => expect(JSON.stringify(r).length).toBeLessThan(1024),
  },
  'projects.list': {
    request: {},
    within: (r) => expect(JSON.stringify(r).length).toBeLessThan(4096),
  },
  'hierarchy.loadout': {
    request: {},
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(r.rows).toHaveLength(500);
      expect(r.rows.at(-1)!.kind).toBe('connectors');
      expect(r.problems.join()).toContain('The list is cut');
    },
  },
  'hierarchy.roster': {
    request: { limit: HUGE },
    within: (r) => {
      expect(r.total).toBe(250);
      expect(r.items).toHaveLength(200);
      expect(r.cursor).toBe('200');
    },
  },
  'hierarchy.status': {
    request: { limit: HUGE },
    within: (r) => {
      expect(r.total).toBe(250);
      expect(r.items.length).toBeLessThanOrEqual(200);
    },
  },
  'hierarchy.boardCounts': {
    request: {},
    within: (r) => expect(Object.keys(r)).toHaveLength(4),
  },
  'hierarchy.boardItems': {
    request: { limit: HUGE },
    within: (r) => expect(r.items.length).toBeLessThanOrEqual(200),
  },
  'hierarchy.heldPrs': {
    request: { limit: HUGE },
    within: (r) => {
      expect(r.total).toBe(250);
      expect(r.items).toHaveLength(200);
    },
  },
  'hierarchy.verdict': {
    request: { taskId: 'AISDLC-1' },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(Buffer.byteLength(r.text)).toBeLessThanOrEqual(32 * 1024);
      expect(r.truncated).toBe(true);
    },
  },
  'hierarchy.escalations': {
    request: { limit: HUGE },
    within: (r) => {
      expect(r.total).toBe(250);
      expect(r.items).toHaveLength(200);
      expect(r.items.every((e) => (e.message?.length ?? 0) <= 1000)).toBe(true);
    },
  },
  'hierarchy.escalation': {
    request: { taskId: 'AISDLC-1' },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(Buffer.byteLength(r.text)).toBeLessThanOrEqual(32 * 1024);
      expect(r.truncated).toBe(true);
    },
  },
  'hierarchy.logTail': {
    request: { taskId: 'AISDLC-1', lines: HUGE },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(r.lines).toHaveLength(200);
      expect(r.lines.every((l) => l.length <= 1000)).toBe(true);
      expect(r.truncated).toBe(true);
    },
  },
  'hierarchy.watchdog': {
    request: {},
    within: (r) => {
      const row = r.report!.rows[0] as { pending: unknown[]; pendingCount: number };
      expect(row.pendingCount).toBe(500);
      expect(row.pending).toHaveLength(10);
    },
  },
  'hierarchy.paneTail': {
    request: { session: roster(), lines: HUGE },
    within: (r) => {
      expect(r.tail?.lines).toHaveLength(200);
      expect(r.tail?.truncated).toBe(true);
    },
  },
  'decisions.list': {
    request: { limit: HUGE },
    within: (r) => {
      expect(r.total).toBe(131);
      expect(r.items).toHaveLength(100);
      expect(r.nextCursor).toBe('100');
    },
  },
  'decisions.show': {
    request: { decisionId: 'DEC-0999' },
    within: () => undefined, // refused: see the test below
  },
  'decisions.evidence': {
    request: { decisionId: 'DEC-0002' },
    within: (r) => expect(r.status).toBe('no-ledger'),
  },
  'decisions.graph': {
    request: {},
    within: (r) => {
      expect(r.order).toHaveLength(131);
      expect(r.withoutBlock).toBe(131);
      expect(r.links).toEqual([]);
    },
  },
  'decisions.researchStatus': {
    request: { decisionId: 'DEC-0002' },
    within: (r) => expect(r.state).toBe('none'),
  },
  'decisions.proposalStatus': {
    request: { decisionId: 'DEC-0002' },
    within: (r) => expect(r.state).toBe('none'),
  },
  'knowledge.query': {
    request: { text: 'gateways', limit: HUGE },
    within: (r) => {
      // The index returns what scores; the page is never longer than the bound.
      expect(r.items.length).toBeGreaterThan(0);
      expect(r.items.length).toBeLessThanOrEqual(200);
    },
  },
  'knowledge.related': {
    request: { id: 'hub', depth: 1, limit: HUGE },
    within: (r) => {
      expect(r.total).toBe(250);
      expect(r.items).toHaveLength(200);
    },
  },
  'knowledge.tree': {
    request: { trunk: 'systems', limit: HUGE },
    within: (r) => {
      expect(r.total).toBeGreaterThan(250);
      expect(r.items).toHaveLength(200);
    },
  },
  'knowledge.get': {
    request: { id: 'hub' },
    within: (r) => {
      expect(r.entry?.relationsTotal).toBe(250);
      expect(r.entry?.relations).toHaveLength(200);
    },
  },
  'knowledge.graph': {
    request: { id: 'hub', depth: 99, maxNodes: HUGE },
    within: (r) => {
      expect(r.nodes).toHaveLength(200);
      expect(r.nodesLimited).toBe(true);
      expect(r.depth).toBe(3);
      expect(r.depthLimited).toBe(true);
    },
  },
  'backlog.list': {
    request: { state: 'open', limit: HUGE },
    within: (r) => {
      expect(r.total).toBe(251);
      expect(r.items).toHaveLength(200);
    },
  },
  'backlog.show': {
    request: { taskId: 'AISDLC-HUGE' },
    within: () => undefined, // refused: see the test below
  },
  'worktrees.list': {
    request: { limit: HUGE },
    within: (r) => {
      expect(r.total).toBeGreaterThan(250);
      expect(r.items).toHaveLength(200);
    },
  },
  'worktrees.diffSummary': {
    request: { worktree: '', maxFiles: HUGE },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(r.files).toHaveLength(1000);
      expect(r.omitted).toBe(r.totalFiles - 1000);
    },
  },
  'worktrees.fileDiff': {
    request: { worktree: '', file: 'big.txt', maxBytes: HUGE * 10 },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(r.truncated).toBe(true);
      expect(r.diff.length).toBeLessThanOrEqual(1024 * 1024);
    },
  },
  'config.files': {
    request: { maxBytes: HUGE * 10 },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(r.files.every((f) => f.bytes <= 64 * 1024)).toBe(true);
    },
  },
  'extensions.list': {
    request: { limit: HUGE },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(r.total).toBeGreaterThan(250);
      expect(r.items).toHaveLength(200);
    },
  },
  'extensions.show': {
    request: { kind: 'rule', id: '' },
    within: (r) => {
      if (!r.ok) throw new Error(r.reason);
      expect(r.text).toHaveLength(64 * 1024);
      expect(r.truncated).toBe(true);
    },
  },
  'rfcs.list': {
    request: { limit: HUGE },
    within: (r) => {
      expect(r.total).toBe(251);
      expect(r.items).toHaveLength(200);
    },
  },
  'rfcs.show': {
    request: { id: 'RFC-0900', maxBytes: HUGE },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(r.bytes).toBeLessThanOrEqual(64 * 1024);
      expect(r.nextOffset).not.toBeNull();
    },
  },
  'rfcs.detail': {
    request: { id: 'RFC-0900' },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(r.summary.length).toBeLessThanOrEqual(600);
      expect(r.questions.length).toBeLessThanOrEqual(50);
      expect(r.tasks.length).toBeLessThanOrEqual(200);
    },
  },
  'resources.read': {
    request: { span: '14d' },
    within: (r) => expect(r.points.length).toBeLessThanOrEqual(500),
  },
  'resources.warnings': {
    request: {},
    // One warning per condition at most.
    within: (r) => expect(r.warnings.length).toBeLessThanOrEqual(5),
  },
  'update.status': {
    request: {},
    within: (r) => expect(r.build.error?.length ?? 0).toBeLessThanOrEqual(8192),
  },
  'resources.limits': {
    request: {},
    within: (r) => expect(r.rows.length).toBeLessThan(50),
  },
  'runs.list': {
    request: { limit: HUGE },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(r.total).toBe(250);
      expect(r.items).toHaveLength(200);
    },
  },
  'runs.show': {
    request: { runId: RUN_ID, logLimit: HUGE },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(r.logs.total).toBe(500);
      expect(r.logs.items).toHaveLength(200);
      expect(r.logs.items.every((l) => l.msg.length <= 4100)).toBe(true);
    },
  },
  'runs.transcript': {
    request: { runId: RUN_ID },
    within: (r) => {
      if (!r.ok || !('entries' in r)) throw new Error('expected a page');
      expect(r.entries.length).toBeGreaterThan(0);
      expect(r.entries.every((e) => e.text.length <= 64 * 1024 + 20)).toBe(true);
      expect(r.next).toBeDefined();
    },
  },
  'memory.list': {
    request: { limit: HUGE },
    within: (r) => {
      expect(r.total).toBe(251);
      expect(r.items).toHaveLength(200);
    },
  },
  'memory.show': {
    request: { file: 'big.md', maxBytes: HUGE },
    within: (r) => {
      if (!r.ok) throw new Error('expected ok');
      expect(r.bytes).toBeLessThanOrEqual(64 * 1024);
      expect(r.nextOffset).not.toBeNull();
    },
  },
};

const refused: ReadCallName[] = ['decisions.show', 'backlog.show'];

describe('response size bounds, per call (AC3)', () => {
  it('has a bound case for every call', () => {
    expect(Object.keys(cases).sort()).toEqual([...readCallNames].sort());
  });

  it.each(readCallNames.filter((n) => !refused.includes(n)))(
    '%s answers a larger-than-bound fixture within its bound',
    async (name) => {
      const c = cases[name] as Case<CallName>;
      const req = { ...c.request } as Record<string, unknown>;
      if ('worktree' in req) req.worktree = fx.worktree;
      // The id of the large rule, as the list would give it.
      if (name === 'extensions.show') {
        const file = path.join(fx.root, '.claude', 'rules', 'big.md');
        req.id = createHash('sha256')
          .update(JSON.stringify(['rule', file, '']))
          .digest('hex')
          .slice(0, 16);
      }
      rawFrameBytes = 0;
      const res = await client.call(name, req as never);
      c.within(res as never);
      expect(rawFrameBytes).toBeLessThanOrEqual(MAX_RESPONSE_BYTES);
    },
  );

  it.each(refused)(
    '%s refuses a single record larger than the frame limit instead of sending it',
    async (name) => {
      const c = cases[name];
      rawFrameBytes = 0;
      await expect(client.call(name, c.request as never)).rejects.toMatchObject({
        code: 'response-too-large',
      });
      expect(rawFrameBytes).toBeLessThan(1024);
    },
  );

  it('cuts the input and output of one opened tool call', async () => {
    const r = await client.call('runs.transcript', { runId: RUN_ID, entry: 'big' });
    if (!r.ok || !('call' in r)) throw new Error('expected a call');
    expect(JSON.stringify(r).length).toBeLessThan(600 * 1024);
    expect(r.call.output!.endsWith('(cut)')).toBe(true);
  });

  it('keeps the connection usable after a refusal', async () => {
    expect((await client.call('hierarchy.boardCounts', {})).queued).toBe(0);
  });

  it('cuts a file diff at 64 KiB by default', async () => {
    const r = await client.call('worktrees.fileDiff', { worktree: fx.worktree, file: 'big.txt' });
    if (!r.ok) throw new Error('expected ok');
    expect(r.truncated).toBe(true);
    expect(r.diff.length).toBeLessThanOrEqual(64 * 1024);
  });
});
