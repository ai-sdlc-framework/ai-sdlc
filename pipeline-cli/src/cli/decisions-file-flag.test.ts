/**
 * AISDLC-1161 — the decisions CLI `--file` flag from the Pattern-C parent (no active task):
 * the event reaches a cli-file branch on origin and nothing lands in the parent's store.
 * Hermetic: a local bare repo is origin; a fake `gh` on PATH records the PRs it "opens"
 * and lists them as open (AISDLC-1388).
 */
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildDecisionsCli } from './decisions.js';
import {
  makeOperatorAnsweredEvent,
  appendDecisionEvent,
  readDecisionEvents,
} from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import { foldDecisionEvents } from '../decisions/projection.js';
import { buildOperatorDigest } from '../decisions/operator-digest.js';
import type { DecisionEvent } from '../decisions/decision-record.js';
import { CAN_EXEC_TMP } from '../__test-helpers/can-exec-tmp.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import {
  PASSING_LEDGER,
  withEvidence,
  writePassingLedger,
} from '../__test-helpers/evidence-ledger-fixture.js';

// AISDLC-1576: answering checks the caller's verified authority; the test process must read as
// an operator terminal, not as a descendant of a live roster session.
vi.mock('../decisions/escalation-chain.js', async (orig) => {
  const real = await orig<typeof import('../decisions/escalation-chain.js')>();
  return {
    ...real,
    createSystemChainDeps: (workDir: string) => ({
      ...real.createSystemChainDeps(workDir),
      identity: { readSessions: () => [], parentPid: () => null, comm: () => '', startPid: 0 },
    }),
  };
});

const T = 60_000;
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();

const EVENTS = '.ai-sdlc/_decisions/events';
let root: string;
let origin: string;
let parent: string;
let saved: Record<string, string | undefined>;
let savedArgv: string[];
let savedOut: typeof process.stdout.write;
let savedErr: typeof process.stderr.write;
let savedExit: typeof process.exit;
let errs: string[];
let outs: string[];

// Fake gh: `pr create --head <b>` records an open PR and prints its URL; `pr list` prints them.
const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs');
const db = process.env.FAKE_GH_DB;
const prs = fs.existsSync(db) ? JSON.parse(fs.readFileSync(db, 'utf8')) : [];
const a = process.argv.slice(2);
fs.appendFileSync(db + '.calls', a.slice(0, 2).join(' ') + '\\n');
if (a[0] === 'pr' && a[1] === 'create') {
  const n = prs.length + 1;
  const url = 'https://github.com/o/r/pull/' + n;
  prs.push({ number: n, url, headRefName: a[a.indexOf('--head') + 1] });
  fs.writeFileSync(db, JSON.stringify(prs));
  console.log(url);
} else if (a[0] === 'pr' && a[1] === 'view') {
  console.log(JSON.stringify({ state: 'OPEN' }));
} else if (a[0] === 'pr' && a[1] === 'list') {
  console.log(JSON.stringify(prs));
}
`;
let ghDb: string;
const ghCalls = (): string[] =>
  existsSync(`${ghDb}.calls`)
    ? readFileSync(`${ghDb}.calls`, 'utf8').split('\n').filter(Boolean)
    : [];

const ids = (dir: string) => (existsSync(dir) ? readdirSync(dir) : []);
const remoteBranch = (prefix: string): string => {
  const found = git(
    parent,
    'for-each-ref',
    '--format=%(refname:short)',
    `refs/remotes/origin/${prefix}*`,
  )
    .split('\n')
    .filter(Boolean);
  expect(found).toHaveLength(1);
  return found[0].replace(/^origin\//, '');
};
const remoteFiles = (branch: string) =>
  git(parent, 'ls-tree', '--name-only', `origin/${branch}:${EVENTS}`).split('\n').filter(Boolean);

beforeEach(() => {
  saved = {
    flag: process.env.AI_SDLC_DECISION_CATALOG,
    task: process.env.AI_SDLC_ACTIVE_TASK_ID,
    nr: process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST,
    path: process.env.PATH,
    db: process.env.FAKE_GH_DB,
  };
  process.env.AI_SDLC_DECISION_CATALOG = 'experimental';
  process.env.AI_SDLC_DECISIONS_NO_REMOTE_PERSIST = '1';
  delete process.env.AI_SDLC_ACTIVE_TASK_ID;
  root = mkdtempSync(join(tmpdir(), 'cli-dec-file-'));
  origin = join(root, 'origin.git');
  parent = join(root, 'parent');
  git(root, 'init', '--bare', '-b', 'main', origin);
  git(root, 'clone', origin, parent);
  git(parent, 'config', 'user.email', 't@t.invalid');
  git(parent, 'config', 'user.name', 't');
  writeFileSync(join(parent, 'README.md'), 'x');
  git(parent, 'add', '.');
  git(parent, 'commit', '-m', 'init');
  git(parent, 'push', '-u', 'origin', 'HEAD:main');
  mkdirSync(join(parent, '.worktrees'), { recursive: true });
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), FAKE_GH);
  chmodSync(join(bin, 'gh'), 0o755);
  ghDb = join(root, 'gh-prs.json');
  process.env.FAKE_GH_DB = ghDb;
  process.env.PATH = `${bin}:${process.env.PATH ?? ''}`;
  errs = [];
  outs = [];
  savedArgv = process.argv;
  savedOut = process.stdout.write.bind(process.stdout);
  savedErr = process.stderr.write.bind(process.stderr);
  savedExit = process.exit;
  process.stdout.write = ((c: string | Uint8Array) => {
    outs.push(String(c));
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((c: string | Uint8Array) => {
    errs.push(String(c));
    return true;
  }) as typeof process.stderr.write;
  process.exit = ((code?: number) => {
    throw new Error(`process.exit(${code})`);
  }) as typeof process.exit;
}, T);

afterEach(() => {
  process.argv = savedArgv;
  process.stdout.write = savedOut;
  process.stderr.write = savedErr;
  process.exit = savedExit;
  for (const [k, v] of [
    ['AI_SDLC_DECISION_CATALOG', saved.flag],
    ['AI_SDLC_ACTIVE_TASK_ID', saved.task],
    ['AI_SDLC_DECISIONS_NO_REMOTE_PERSIST', saved.nr],
    ['PATH', saved.path],
    ['FAKE_GH_DB', saved.db],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  removeFixtureDir(root);
});

async function run(...args: string[]): Promise<void> {
  process.argv = ['node', 'cli-decisions', '--work-dir', parent, ...withEvidence(parent, args)];
  await buildDecisionsCli().parseAsync();
}

const ADD = [
  'add',
  '--summary',
  's',
  '--scope',
  'workspace',
  '--option',
  'opt-a:A',
  '--option',
  'opt-b:B',
];

describe('decisions CLI --file from the Pattern-C parent (AISDLC-1161)', () => {
  it(
    'AC-3: add without --file is refused and the message names --file',
    async () => {
      await expect(run(...ADD)).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toMatch(/--file/);
      expect(ids(join(parent, EVENTS))).toEqual([]);
    },
    T,
  );

  it(
    'AISDLC-1388 AC-1: add --file without --pr is refused and nothing is published',
    async () => {
      await expect(run(...ADD, '--file')).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain(
        'add --file needs --pr: a filing branch without a PR never lands',
      );
      git(parent, 'fetch', 'origin');
      expect(
        git(parent, 'for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin/ai-sdlc/'),
      ).toBe('');
      expect(ghCalls()).toEqual([]);
    },
    T,
  );

  it(
    'AISDLC-1579: answer --file without --pr is refused before any push',
    async () => {
      await expect(run('answer', 'DEC-0001', 'opt-a', '--file')).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain(
        'answer --file needs --pr: a filing branch without a PR never lands',
      );
      git(parent, 'fetch', 'origin');
      expect(
        git(parent, 'for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin/ai-sdlc/'),
      ).toBe('');
      expect(ghCalls()).toEqual([]);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AC-1: add --file --pr files the event on a cli-file branch and opens its PR, parent store unchanged',
    async () => {
      await run(...ADD, '--file', '--pr');
      expect(ids(join(parent, EVENTS))).toEqual([]);
      git(parent, 'fetch', 'origin');
      expect(remoteFiles(remoteBranch('ai-sdlc/file-dec-0001-add-')).join('\n')).toContain(
        'decision-opened',
      );
      expect(ghCalls()).toEqual(['pr create']);
    },
    T,
  );

  it(
    'AISDLC-1726: answer --file names the events/ folder and the file that carries the id',
    async () => {
      const bad = '2026-05-01T00-00-00.000Z__DEC-0042__decision-opened__0123456789ab.json';
      mkdirSync(join(parent, EVENTS), { recursive: true });
      writeFileSync(
        join(parent, EVENTS, bad),
        JSON.stringify(
          makeDecisionOpenedEvent({
            by: 'test-author',
            decisionId: 'DEC-0007',
            source: 'ad-hoc',
            scope: 'workspace',
            summary: 's',
            options: [{ id: 'opt-a', description: 'A' }],
          }),
        ) + '\n',
      );
      await expect(
        run('answer', 'DEC-0042', 'opt-a', '--by', 'op@test', '--rationale', 'r', '--file', '--pr'),
      ).rejects.toThrow('process.exit(1)');
      const err = errs.join('');
      expect(err).toContain(`no decision-opened event for DEC-0042 in ${EVENTS}/`);
      expect(err).not.toContain('events.jsonl');
      expect(err).toContain(`${bad} (file name says DEC-0042, body says DEC-0007)`);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1388 AC-2: answer --file while the add PR is open appends to the add branch',
    async () => {
      await run(...ADD, '--file', '--pr');
      git(parent, 'fetch', 'origin');
      const addBranch = remoteBranch('ai-sdlc/file-dec-0001-add-');
      await run(
        'answer',
        'DEC-0001',
        'opt-b',
        '--by',
        'op@test',
        '--rationale',
        'r',
        '--file',
        '--pr',
      );
      expect(ids(join(parent, EVENTS))).toEqual([]);
      git(parent, 'fetch', 'origin');
      const files = remoteFiles(addBranch).join('\n');
      expect(files).toContain('decision-opened');
      expect(files).toContain('operator-answered');
      expect(
        git(
          parent,
          'for-each-ref',
          '--format=%(refname:short)',
          'refs/remotes/origin/ai-sdlc/file-dec-0001-answer-*',
        ),
      ).toBe('');
      // one PR only: the answer rides the open add PR
      expect(ghCalls()).toEqual(['pr create', 'pr list', 'pr view']);
      expect(outs.join('')).toContain('decision answered: DEC-0001');
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AC-2: answer --file works when decision-opened is only on origin/main',
    async () => {
      const other = join(root, 'other');
      git(root, 'clone', origin, other);
      git(other, 'config', 'user.email', 't@t.invalid');
      git(other, 'config', 'user.name', 't');
      appendDecisionEvent(
        makeDecisionOpenedEvent({
          by: 'test-author',
          decisionId: 'DEC-0001',
          source: 'ad-hoc',
          scope: 'workspace',
          summary: 's',
          options: [
            { id: 'opt-a', description: 'a' },
            { id: 'opt-b', description: 'b' },
          ],
        } as Parameters<typeof makeDecisionOpenedEvent>[0]),
        { workDir: other },
      );
      git(other, 'add', '.');
      git(other, 'commit', '-m', 'open');
      git(other, 'push', 'origin', 'HEAD:main');

      await expect(
        run('answer', 'DEC-0001', 'nope', '--by', 'op@test', '--rationale', 'r', '--file', '--pr'),
      ).rejects.toThrow(/process.exit|not an option/);
      await run(
        'answer',
        'DEC-0001',
        'opt-b',
        '--by',
        'op@test',
        '--rationale',
        'r',
        '--file',
        '--pr',
      );
      expect(ids(join(parent, EVENTS))).toEqual([]);
      git(parent, 'fetch', 'origin');
      expect(remoteFiles(remoteBranch('ai-sdlc/file-dec-0001-answer-')).join('\n')).toContain(
        'operator-answered',
      );
      // AISDLC-1579: the filing always opens its PR, so the answer is reported as filed
      expect(outs.join('')).toContain('decision answered: DEC-0001');
      expect(outs.join('')).not.toContain('answer pushed without a PR');
      // AISDLC-1388 AC-3: a decision on main never looks for an open filing PR; it only opens its own
      expect(ghCalls()).toEqual(['pr create']);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1165: supersede --file routes through cli-file like answer --file',
    async () => {
      for (const decisionId of ['DEC-0001', 'DEC-0002']) {
        appendDecisionEvent(
          makeDecisionOpenedEvent({
            by: 'test-author',
            decisionId,
            source: 'ad-hoc',
            scope: 'workspace',
            summary: 's',
            options: [
              { id: 'opt-a', description: 'a' },
              { id: 'opt-b', description: 'b' },
            ],
          } as Parameters<typeof makeDecisionOpenedEvent>[0]),
          { workDir: parent },
        );
      }
      git(parent, 'add', '.');
      git(parent, 'commit', '-m', 'open');
      git(parent, 'push', 'origin', 'HEAD:main');
      const before = ids(join(parent, EVENTS)).length;
      await run(
        'supersede',
        'DEC-0001',
        '--by',
        'DEC-0002',
        '--reason',
        'overruled',
        '--file',
        '--pr',
      );
      expect(ids(join(parent, EVENTS)).length).toBe(before);
      git(parent, 'fetch', 'origin');
      expect(remoteFiles(remoteBranch('ai-sdlc/file-dec-0001-superseded-')).join('\n')).toContain(
        'superseded',
      );
    },
    T,
  );

  const WITHDRAW = [
    'withdraw',
    'DEC-0001',
    '--reason',
    'moot',
    '--actor',
    'planner',
    '--file',
    '--pr',
  ];

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1501 AC-3: withdraw --file --pr files the event on a -withdrawn- branch',
    async () => {
      appendDecisionEvent(
        makeDecisionOpenedEvent({
          decisionId: 'DEC-0001',
          by: 'test',
          source: 'ad-hoc',
          scope: 'workspace',
          summary: 's',
          options: [{ id: 'opt-a', description: 'a' }],
        } as Parameters<typeof makeDecisionOpenedEvent>[0]),
        { workDir: parent },
      );
      git(parent, 'add', '.');
      git(parent, 'commit', '-m', 'open');
      git(parent, 'push', 'origin', 'HEAD:main');
      const before = ids(join(parent, EVENTS)).length;
      await run(...WITHDRAW, '--pr');
      expect(ids(join(parent, EVENTS)).length).toBe(before);
      git(parent, 'fetch', 'origin');
      const branch = remoteBranch('ai-sdlc/file-dec-0001-withdrawn-');
      expect(branch).toMatch(/^ai-sdlc\/file-dec-0001-withdrawn-\d{4}$/);
      expect(remoteFiles(branch).join('\n')).toContain('decision-withdrawn');
      expect(ghCalls()).toEqual(['pr create']);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1501 AC-3: withdraw --file appends to the open add PR branch, once',
    async () => {
      await run(...ADD, '--file', '--pr');
      git(parent, 'fetch', 'origin');
      const addBranch = remoteBranch('ai-sdlc/file-dec-0001-add-');
      await run(...WITHDRAW, '--pr');
      git(parent, 'fetch', 'origin');
      expect(remoteFiles(addBranch).join('\n')).toContain('decision-withdrawn');
      expect(ghCalls()).toEqual(['pr create', 'pr list', 'pr view']);
      await expect(run(...WITHDRAW, '--pr')).rejects.toThrow('process.exit(1)');
      await expect(
        run('answer', 'DEC-0001', 'opt-b', '--by', 'op@test', '--rationale', 'r', '--file', '--pr'),
      ).rejects.toThrow('process.exit(1)');
      expect(errs.join('').match(/DEC-0001 is already withdrawn/g)).toHaveLength(2);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1501 AC-2: withdraw --file refuses a decision answered on the add branch, and an unknown id',
    async () => {
      await run(...ADD, '--file', '--pr');
      await run(
        'answer',
        'DEC-0001',
        'opt-b',
        '--by',
        'op@test',
        '--rationale',
        'r',
        '--file',
        '--pr',
      );
      await expect(run(...WITHDRAW, '--pr')).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain('DEC-0001 is already answered');
      await expect(
        run('withdraw', 'DEC-0099', '--reason', 'r', '--actor', 'a', '--file', '--pr'),
      ).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain('no decision-opened event for DEC-0099');
    },
    T,
  );

  const LEDGER = '.ai-sdlc/decisions/evidence/DEC-0001.json';
  const ANSWER = [
    'answer',
    'DEC-0001',
    'opt-b',
    '--by',
    'op@test',
    '--rationale',
    'r',
    '--file',
    '--pr',
  ];
  /** Run without the fixture's automatic `--evidence`. */
  async function runBare(...args: string[]): Promise<void> {
    process.argv = ['node', 'cli-decisions', '--work-dir', parent, ...args];
    await buildDecisionsCli().parseAsync();
  }
  /** `add --file --pr`; returns the filing branch. The parent gets no local ledger. */
  async function fileAdd(): Promise<string> {
    await run(...ADD, '--file', '--pr');
    git(parent, 'fetch', 'origin');
    expect(existsSync(join(parent, LEDGER))).toBe(false);
    return remoteBranch('ai-sdlc/file-dec-0001-add-');
  }
  function storeBadLocalLedger(): void {
    mkdirSync(join(parent, '.ai-sdlc/decisions/evidence'), { recursive: true });
    writeFileSync(join(parent, LEDGER), '{not json');
  }
  /** Replace the ledger on the filing branch, from a second clone. */
  function pushBranchLedger(branch: string, content: string | null): void {
    const other = join(root, 'other');
    git(root, 'clone', '-b', branch, origin, other);
    git(other, 'config', 'user.email', 't@t.invalid');
    git(other, 'config', 'user.name', 't');
    if (content === null) git(other, 'rm', '-q', LEDGER);
    else writeFileSync(join(other, LEDGER), content);
    git(other, 'commit', '-am', 'ledger');
    git(other, 'push', 'origin', `HEAD:refs/heads/${branch}`);
  }

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1500 AC-1: answer reads the ledger from the open add filing branch',
    async () => {
      const branch = await fileAdd();
      await runBare(...ANSWER);
      git(parent, 'fetch', 'origin');
      expect(remoteFiles(branch).join('\n')).toContain('operator-answered');
      expect(existsSync(join(parent, LEDGER))).toBe(false);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1500 AC-1: answer reads the ledger from origin/main once the add PR merged',
    async () => {
      const branch = await fileAdd();
      git(parent, 'push', 'origin', `refs/remotes/origin/${branch}:refs/heads/main`);
      // drop the tracking ref update so answer has to fetch main itself
      git(parent, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
      await runBare(...ANSWER);
      git(parent, 'fetch', 'origin');
      expect(remoteFiles(remoteBranch('ai-sdlc/file-dec-0001-answer-')).join('\n')).toContain(
        'operator-answered',
      );
      // a decision on main never looks for an open filing PR; each filing opens its own
      expect(ghCalls()).toEqual(['pr create', 'pr create']);
      expect(existsSync(join(parent, LEDGER))).toBe(false);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1500 AC-2: an explicit --evidence wins over a local and a remote ledger',
    async () => {
      await fileAdd();
      storeBadLocalLedger();
      await runBare(...ANSWER, '--evidence', writePassingLedger());
      expect(errs.join('')).not.toMatch(/refused/);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1500 AC-2: a local ledger wins over the remote ones',
    async () => {
      await fileAdd();
      storeBadLocalLedger();
      await expect(runBare(...ANSWER)).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain(`evidence ledger ${join(parent, LEDGER)} fails`);
      expect(ghCalls()).toEqual(['pr create']);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1500: a remote ledger is checked like any other and its source is named',
    async () => {
      const branch = await fileAdd();
      pushBranchLedger(branch, '{not json');
      await expect(runBare(...ANSWER)).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain(`evidence ledger origin/${branch}:${LEDGER} fails`);
      expect(errs.join('')).toMatch(/ledger: not valid JSON/);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1500 AC-3: the refusal lists every place searched',
    async () => {
      const branch = await fileAdd();
      pushBranchLedger(branch, null);
      await expect(runBare(...ANSWER)).rejects.toThrow('process.exit(1)');
      const msg = errs.join('');
      expect(msg).toContain(join(parent, LEDGER));
      expect(msg).toContain(`origin/main:${LEDGER}`);
      expect(msg).toContain(`origin/${branch}:${LEDGER}`);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1500 AC-3: with no add PR, or a failing gh or fetch, the refusal says so',
    async () => {
      await expect(runBare(...ANSWER)).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain('open add filing branch of DEC-0001 (no open add PR found)');
      errs.length = 0;
      writeFileSync(join(root, 'bin', 'gh'), '#!/bin/sh\necho boom >&2\nexit 1\n');
      git(parent, 'remote', 'set-url', 'origin', join(root, 'gone.git'));
      await expect(runBare(...ANSWER)).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toMatch(/origin\/main:\S+ \(fetch failed: /);
      expect(errs.join('')).toContain('gh pr list failed: boom');
    },
    T,
  );

  const OTHER_LEDGER = { ...PASSING_LEDGER, ref: 'researched-later' };
  const attach = (ledger: unknown, ...extra: string[]): Promise<void> =>
    runBare(
      'evidence',
      'attach',
      'DEC-0001',
      writePassingLedger(ledger),
      ...extra,
      '--file',
      '--pr',
    );
  const RECOMMEND = [
    '--recommend',
    'opt-b',
    '--reason',
    'cheaper',
    '--counter-argument',
    'opt-a is known',
  ];
  const shownOn = (ref: string): string => git(parent, 'show', `origin/${ref}:${LEDGER}`);
  /** Put an opened decision (and optionally its answer) on main. */
  function openOnMain(answered = false): void {
    appendDecisionEvent(
      makeDecisionOpenedEvent({
        decisionId: 'DEC-0001',
        by: 'test',
        source: 'ad-hoc',
        scope: 'workspace',
        summary: 's',
        options: [
          { id: 'opt-a', description: 'a' },
          { id: 'opt-b', description: 'b' },
        ],
      } as Parameters<typeof makeDecisionOpenedEvent>[0]),
      { workDir: parent },
    );
    if (answered) {
      appendDecisionEvent(
        makeOperatorAnsweredEvent({
          decisionId: 'DEC-0001',
          chosenOptionId: 'opt-a',
          by: 'planner',
          rationale: 'r',
        }),
        { workDir: parent },
      );
    }
    git(parent, 'add', '.');
    git(parent, 'commit', '-m', 'open');
    git(parent, 'push', 'origin', 'HEAD:main');
  }

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1661 AC-5: evidence attach --file --pr files the ledger and writes no local copy',
    async () => {
      openOnMain();
      const before = ids(join(parent, EVENTS)).length;
      await attach(OTHER_LEDGER);
      git(parent, 'fetch', 'origin');
      const branch = remoteBranch('ai-sdlc/file-dec-0001-evidence-');
      expect(shownOn(branch)).toContain('researched-later');
      expect(existsSync(join(parent, LEDGER))).toBe(false);
      expect(ids(join(parent, EVENTS))).toHaveLength(before);
      expect(outs.join('')).toContain('evidence ledger attached: DEC-0001');
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1661: attach appends to the open add PR and says it replaced the ledger; a later one replaces the recommendation',
    async () => {
      const branch = await fileAdd();
      await attach(OTHER_LEDGER, ...RECOMMEND);
      expect(outs.join('')).toContain('evidence ledger replaced: DEC-0001');
      await new Promise((r) => setTimeout(r, 5));
      await attach(
        OTHER_LEDGER,
        '--recommend',
        'opt-a',
        '--reason',
        'after all',
        '--counter-argument',
        'opt-b is new',
      );
      git(parent, 'fetch', 'origin');
      expect(shownOn(branch)).toContain('researched-later');
      const events = remoteFiles(branch)
        .filter((f) => f.includes('research-recommendation'))
        .map((f) => git(parent, 'show', `origin/${branch}:${EVENTS}/${f}`))
        .join('\n');
      expect(events).toContain('"counterArgument":"opt-a is known"');
      expect(events).toContain('"counterArgument":"opt-b is new"');
      expect(remoteFiles(branch).filter((f) => f.includes('research-recommendation'))).toHaveLength(
        2,
      );
      await expect(
        attach(OTHER_LEDGER, '--recommend', 'zz', '--reason', 'r', '--counter-argument', 'c'),
      ).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain('option zz is not an option of DEC-0001');
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AISDLC-1661: attach --file refuses a ledger main already has, an unknown id and an answered decision',
    async () => {
      openOnMain();
      await attach(OTHER_LEDGER);
      git(parent, 'fetch', 'origin');
      const branch = remoteBranch('ai-sdlc/file-dec-0001-evidence-');
      git(parent, 'push', 'origin', `refs/remotes/origin/${branch}:refs/heads/main`);
      await expect(attach(OTHER_LEDGER)).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain('origin/main already has this DEC-0001 ledger');
      await expect(
        runBare('evidence', 'attach', 'DEC-0099', writePassingLedger(), '--file', '--pr'),
      ).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain('no decision-opened event for DEC-0099');
    },
    T,
  );

  it(
    'AISDLC-1661: attach --file checks the state on origin/main, not only locally',
    async () => {
      openOnMain(true);
      // the local store lags main: no decision here
      git(parent, 'rm', '-rq', EVENTS);
      await expect(attach(OTHER_LEDGER)).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain('DEC-0001 is answered, not open');
      expect(ghCalls()).not.toContain('pr create');
    },
    T,
  );

  it(
    'answer without --file on a decision absent locally still fails',
    async () => {
      await expect(
        run('answer', 'DEC-0001', 'opt-a', '--by', 'op@test', '--rationale', 'r'),
      ).rejects.toThrow('process.exit(1)');
    },
    T,
  );
});

describe('reversing and superseding an answered decision (AISDLC-1576)', () => {
  const minutesAgo = (m: number): Date => new Date(Date.now() - m * 60_000);
  /** DEC-0001..0003 opened on main; `answers` are filed on main too. */
  function seedMain(answers: Array<[string, string, string, number]>): void {
    for (const decisionId of ['DEC-0001', 'DEC-0002', 'DEC-0003']) {
      appendDecisionEvent(
        makeDecisionOpenedEvent({
          by: 'test-author',
          decisionId,
          source: 'ad-hoc',
          scope: 'workspace',
          summary: 's',
          options: [
            { id: 'opt-a', description: 'a' },
            { id: 'opt-b', description: 'b' },
          ],
          now: minutesAgo(100),
        } as Parameters<typeof makeDecisionOpenedEvent>[0]),
        { workDir: parent },
      );
    }
    for (const [decisionId, chosenOptionId, by, ago] of answers) {
      appendDecisionEvent(
        makeOperatorAnsweredEvent({
          decisionId,
          chosenOptionId,
          by,
          rationale: 'r',
          now: minutesAgo(ago),
        }),
        { workDir: parent },
      );
    }
    git(parent, 'add', '.');
    git(parent, 'commit', '-m', 'seed');
    git(parent, 'push', 'origin', 'HEAD:main');
  }
  /** The decision as projected from a filing branch's events plus main's. */
  function projectBranch(branch: string, id: string) {
    const files = (ref: string) =>
      git(parent, 'ls-tree', '--name-only', `${ref}:${EVENTS}/`).split('\n').filter(Boolean);
    const events = [...new Set([...files('origin/main'), ...files(`origin/${branch}`)])].map(
      (f) => {
        const ref = files('origin/main').includes(f) ? 'origin/main' : `origin/${branch}`;
        return JSON.parse(git(parent, 'show', `${ref}:${EVENTS}/${f}`)) as DecisionEvent;
      },
    );
    return foldDecisionEvents(events).get(id)!;
  }
  const answer = (id: string, opt: string, by: string) => [
    'answer',
    id,
    opt,
    '--by',
    by,
    '--rationale',
    'r',
    '--file',
    '--pr',
  ];

  it.skipIf(!CAN_EXEC_TMP)(
    'AC-1: an operator answer with another option reverses a planner answer',
    async () => {
      seedMain([['DEC-0001', 'opt-a', 'planner', 50]]);
      await run(...answer('DEC-0001', 'opt-b', 'operator'));
      git(parent, 'fetch', 'origin');
      const d = projectBranch(remoteBranch('ai-sdlc/file-dec-0001-answer-'), 'DEC-0001');
      expect(d.status.answeredOptionId).toBe('opt-b');
      expect(d.status.answeredBy).toBe('operator');
      expect(d.status.replacedAnswer?.optionId).toBe('opt-a');
      expect(d.status.replacedAnswer?.by).toBe('planner');
    },
    T,
  );

  it(
    'AC-2: the same option by the same answerer is refused as a duplicate',
    async () => {
      seedMain([['DEC-0001', 'opt-a', 'planner', 50]]);
      await expect(run(...answer('DEC-0001', 'opt-a', 'planner'))).rejects.toThrow(
        'process.exit(1)',
      );
      expect(errs.join('')).toContain(
        'duplicate (decisionId, type) pair DEC-0001 operator-answered',
      );
    },
    T,
  );

  it(
    'AC-3: a planner answer on an operator-answered decision is refused, naming the authority rule',
    async () => {
      seedMain([['DEC-0001', 'opt-a', 'operator', 50]]);
      await expect(run(...answer('DEC-0001', 'opt-b', 'planner'))).rejects.toThrow(
        'process.exit(1)',
      );
      expect(errs.join('')).toContain(
        'authority order: operator above planner above every other role',
      );
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AC-4: an operator answer a, then b, then a again is accepted',
    async () => {
      seedMain([
        ['DEC-0001', 'opt-a', 'operator', 60],
        ['DEC-0001', 'opt-b', 'operator', 50],
      ]);
      await run(...answer('DEC-0001', 'opt-a', 'operator'));
      git(parent, 'fetch', 'origin');
      const d = projectBranch(remoteBranch('ai-sdlc/file-dec-0001-answer-'), 'DEC-0001');
      expect(d.status.answeredOptionId).toBe('opt-a');
      expect(d.status.replacedAnswer?.optionId).toBe('opt-b');
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AC-5: supersede of a planner-answered target needs an answered record of at least its authority',
    async () => {
      seedMain([
        ['DEC-0001', 'opt-a', 'planner', 50],
        ['DEC-0002', 'opt-b', 'operator', 40],
        ['DEC-0003', 'opt-a', 'planner', 30],
      ]);
      const sup = (id: string, by: string) => [
        'supersede',
        id,
        '--by',
        by,
        '--reason',
        'overruled',
        '--file',
        '--pr',
      ];
      await run(...sup('DEC-0001', 'DEC-0002'));
      git(parent, 'fetch', 'origin');
      expect(remoteFiles(remoteBranch('ai-sdlc/file-dec-0001-superseded-')).join('\n')).toContain(
        'superseded',
      );
      // an operator-answered target is not superseded by a planner-answered record
      await expect(run(...sup('DEC-0002', 'DEC-0003'))).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain('has less authority');
    },
    T,
  );

  it(
    'AC-5: supersede refuses an answered target when the superseding record is open',
    async () => {
      seedMain([['DEC-0001', 'opt-a', 'planner', 50]]);
      await expect(
        run('supersede', 'DEC-0001', '--by', 'DEC-0002', '--reason', 'x', '--file', '--pr'),
      ).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain('must be answered first');
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AC-7: the reverse command the digest prints for a planner decision is accepted',
    async () => {
      seedMain([['DEC-0001', 'opt-a', 'planner', 50]]);
      const digest = buildOperatorDigest(
        readDecisionEvents({ workDir: parent }).events,
        '1970-01-01T00:00:00Z',
      );
      const printed = digest.answered.find((a) => a.decisionId === 'DEC-0001')!.reverse;
      const command = printed.slice(0, printed.indexOf(' (then'));
      expect(command.startsWith('cli-decisions ')).toBe(true);
      await run(...command.replace('cli-decisions ', '').replace('"<why>"', 'why').split(' '));
      git(parent, 'fetch', 'origin');
      const d = projectBranch(remoteBranch('ai-sdlc/file-dec-0001-answer-'), 'DEC-0001');
      expect(d.status.answeredOptionId).toBe('opt-b');
    },
    T,
  );
});
