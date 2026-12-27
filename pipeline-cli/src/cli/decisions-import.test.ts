/**
 * AISDLC-1491 — the decisions CLI `import` subcommand: local write, list/show, refusal writes
 * nothing, idempotent re-run, and `--file --pr` filing the batch as one branch and one PR.
 * Hermetic: a local bare repo is origin; a fake `gh` on PATH records the PRs it "opens".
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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildDecisionsCli } from './decisions.js';
import { FileRefusal, fileDecisionBatch, type FileDeps } from './file.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { CAN_EXEC_TMP } from '../__test-helpers/can-exec-tmp.js';

const T = 60_000;
const EVENTS = '.ai-sdlc/_decisions/events';
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs');
const db = process.env.FAKE_GH_DB;
fs.appendFileSync(db, process.argv.slice(2, 4).join(' ') + '\\n');
if (process.argv[2] === 'pr' && process.argv[3] === 'create') console.log('https://github.com/o/r/pull/1');
`;

let root: string;
let plain: string;
let out: string[];
let errs: string[];
let saved: Record<string, string | undefined>;
let savedArgv: string[];
let savedOut: typeof process.stdout.write;
let savedErr: typeof process.stderr.write;
let savedExit: typeof process.exit;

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
  root = mkdtempSync(join(tmpdir(), 'cli-dec-import-'));
  plain = join(root, 'plain');
  mkdirSync(plain);
  out = [];
  errs = [];
  savedArgv = process.argv;
  savedOut = process.stdout.write.bind(process.stdout);
  savedErr = process.stderr.write.bind(process.stderr);
  savedExit = process.exit;
  process.stdout.write = ((c: string | Uint8Array) => {
    out.push(String(c));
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

async function run(workDir: string, ...args: string[]): Promise<string> {
  out = [];
  process.argv = ['node', 'cli-decisions', '--work-dir', workDir, ...args];
  await buildDecisionsCli().parseAsync();
  return out.join('');
}

const BATCH = [
  {
    date: '2024-05-01',
    by: 'operator',
    summary: 'Use Postgres',
    decision: 'Postgres for the store',
    rationale: 'ops familiarity',
    source: { file: 'docs/adr/0001.md', ref: 'ADR-1' },
  },
  {
    date: '2025-02-10',
    by: 'operator',
    summary: 'Move to SQLite',
    decision: 'SQLite for the store',
    source: { file: 'advisory/docs/PLAN.md', ref: 'D30' },
    supersedes: 'ADR-1',
  },
];

const writeBatch = (items: unknown): string => {
  const p = join(root, `batch-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(p, JSON.stringify(items));
  return p;
};
const eventFiles = (dir: string) =>
  existsSync(join(dir, EVENTS)) ? readdirSync(join(dir, EVENTS)).sort() : [];

describe('decisions CLI import (AISDLC-1491)', () => {
  it(
    'AC-1/2/4/6: imports, list and show display the records, a re-run is a no-op',
    async () => {
      const file = writeBatch(BATCH);
      const first = JSON.parse(await run(plain, 'import', file));
      expect(first).toMatchObject({
        ok: true,
        imported: 2,
        alreadyImported: false,
        map: { 'ADR-1': 'DEC-0001', D30: 'DEC-0002' },
      });
      const files = eventFiles(plain);
      expect(files).toHaveLength(5);
      expect(files[0]).toMatch(/^2024-05-01T00-00-00\.000Z__DEC-0001__decision-opened__/);
      expect(files.filter((f) => f.includes('__superseded__'))).toEqual([
        expect.stringMatching(/^2025-02-10T00-00-00\.000Z__DEC-0001__superseded__/),
      ]);

      const list = JSON.parse(await run(plain, 'list', '--all', '--format', 'json'));
      const byId = Object.fromEntries(
        (list.decisions as Array<{ metadata: { id: string }; status: { lifecycle: string } }>).map(
          (d) => [d.metadata.id, d],
        ),
      );
      expect(byId['DEC-0001'].status.lifecycle).toBe('superseded');
      expect(byId['DEC-0002'].status.lifecycle).toBe('answered');
      const table = await run(plain, 'list', '--all');
      expect(table).toContain('historical-import');
      expect(table).toContain('superseded -> DEC-0002');
      const shown = await run(plain, 'show', 'DEC-0002');
      expect(shown).toContain('source:      historical-import');
      expect(shown).toContain('imported:    advisory/docs/PLAN.md D30');
      expect(shown).toContain('2025-02-10T00:00:00.000Z  operator-answered by operator');

      const again = JSON.parse(await run(plain, 'import', file));
      expect(again).toEqual({
        ok: true,
        imported: 0,
        alreadyImported: true,
        map: first.map,
      });
      expect(eventFiles(plain)).toEqual(files);
    },
    T,
  );

  it(
    'AC-3: an invalid item, unknown supersedes or already-imported ref writes nothing',
    async () => {
      const bad = [{ ...BATCH[0], date: 'not-a-date' }, BATCH[1]];
      await expect(run(plain, 'import', writeBatch(bad))).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain('refused, nothing written');
      const unknown = [BATCH[0], { ...BATCH[1], supersedes: 'ADR-9' }];
      await expect(run(plain, 'import', writeBatch(unknown))).rejects.toThrow('process.exit(1)');
      expect(eventFiles(plain)).toEqual([]);

      await run(plain, 'import', writeBatch([BATCH[0]]));
      const before = eventFiles(plain);
      await expect(run(plain, 'import', writeBatch(BATCH))).rejects.toThrow('process.exit(1)');
      expect(errs.join('')).toContain('already imported: docs/adr/0001.md ADR-1 (DEC-0001)');
      expect(eventFiles(plain)).toEqual(before);
    },
    T,
  );

  it(
    'refuses an unreadable file, --file without --pr, and a disabled catalog',
    async () => {
      await expect(run(plain, 'import', join(root, 'missing.json'))).rejects.toThrow(
        'process.exit(1)',
      );
      expect(errs.join('')).toContain('cannot read');
      await expect(run(plain, 'import', writeBatch(BATCH), '--file')).rejects.toThrow(
        'process.exit(1)',
      );
      expect(errs.join('')).toContain('import --file needs --pr');
      process.env.AI_SDLC_DECISION_CATALOG = 'off';
      await expect(run(plain, 'import', writeBatch(BATCH))).rejects.toThrow('process.exit(1)');
      expect(eventFiles(plain)).toEqual([]);
    },
    T,
  );

  it.skipIf(!CAN_EXEC_TMP)(
    'AC-5: --file --pr files the whole batch as one branch and one PR',
    async () => {
      const origin = join(root, 'origin.git');
      const parent = join(root, 'parent');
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
      const db = join(root, 'gh-calls');
      process.env.FAKE_GH_DB = db;
      process.env.PATH = `${bin}:${process.env.PATH ?? ''}`;

      const res = JSON.parse(
        await run(parent, 'import', writeBatch(BATCH), '--file', '--pr', '--task-id', 'ARC-329'),
      );
      expect(res).toMatchObject({
        imported: 2,
        path: 'https://github.com/o/r/pull/1',
        map: { 'ADR-1': 'DEC-0001', D30: 'DEC-0002' },
      });
      expect(eventFiles(parent)).toEqual([]);
      expect(readFileSync(db, 'utf8').trim().split('\n')).toEqual(['pr create']);
      git(parent, 'fetch', 'origin');
      const branches = git(
        parent,
        'for-each-ref',
        '--format=%(refname:short)',
        'refs/remotes/origin/ai-sdlc/',
      )
        .split('\n')
        .filter(Boolean);
      expect(branches).toEqual([
        expect.stringMatching(/^origin\/ai-sdlc\/file-dec-0001-dec-0002-import-\d{4}$/),
      ]);
      const ref = branches[0];
      expect(git(parent, 'ls-tree', '--name-only', `${ref}:${EVENTS}`).split('\n')).toHaveLength(5);
      expect(git(parent, 'log', '-1', '--format=%s', ref)).toBe(
        'chore(decisions): import 2 historical decisions DEC-0001..DEC-0002 (ARC-329)',
      );
    },
    T,
  );
});

describe('fileDecisionBatch refusals (AISDLC-1491)', () => {
  const deps = (lsTree: string): FileDeps => ({
    exec: (_cmd, args) => ({
      status: 0,
      stdout: args[0] === 'ls-tree' ? lsTree : '',
      stderr: '',
    }),
    drift: () => null,
    dor: () => null,
  });

  it('refuses an empty batch', () => {
    expect(() =>
      fileDecisionBatch('/repo', { taskId: 't', pr: true, events: [], what: 'x' }, deps('')),
    ).toThrow(FileRefusal);
  });

  it('refuses ids origin/main already has', () => {
    expect(() =>
      fileDecisionBatch(
        '/repo',
        { taskId: 't', pr: true, events: [{ decisionId: 'DEC-0001' }], what: 'x' },
        deps(`${EVENTS}/2024-01-01T00-00-00.000Z__DEC-0001__decision-opened__abc.json\n`),
      ),
    ).toThrow(/origin\/main already has events for DEC-0001/);
  });
});
