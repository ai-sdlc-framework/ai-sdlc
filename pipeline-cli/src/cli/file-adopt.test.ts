import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ADOPT_DOC_REL,
  assertAdoptable,
  buildAdoptTaskDraft,
  loadProtectedPaths,
  protectedChanges,
  readForkPr,
  writeAdoptDraft,
  type ForkPrFacts,
} from './file-adopt.js';
import { FileRefusal, runFileCli, type FileDeps } from './file.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';

const HEAD = 'ad83d5e9bbd5f2d5585ede36311e9b0d7ffe6715';
const C1 = '1111111111111111111111111111111111111111';

const ghJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    number: 2683,
    url: 'https://github.com/o/r/pull/2683',
    title: 'fix(reference): correct EU AI Act references',
    state: 'OPEN',
    isCrossRepository: true,
    headRefOid: HEAD,
    author: { login: 'tausif-ahmed-guardian', name: 'Tausif Ahmed' },
    commits: [
      {
        oid: C1,
        authors: [{ name: 'Tausif Ahmed', email: 't@users.noreply.github.com' }],
      },
      {
        oid: HEAD,
        authors: [
          { name: 'Tausif Ahmed', email: 't@users.noreply.github.com' },
          { name: 'Claude', email: 'noreply@anthropic.com' },
        ],
      },
    ],
    files: [
      { path: 'reference/src/compliance/mappings.ts' },
      { path: 'conformance/parity/manifest.json' },
      { path: 'new/file-added-by-pr.ts' },
      { path: 'weird path: x.ts' },
    ],
    changedFiles: 4,
    ...over,
  });

const ghDeps = (stdout: string, status = 0): FileDeps => ({
  exec: () => ({ status, stdout, stderr: status === 0 ? '' : 'boom' }),
  drift: () => null,
  dor: () => null,
});

const facts = (over: Record<string, unknown> = {}): ForkPrFacts =>
  readForkPr(ghDeps(ghJson(over)), '/nowhere', 2683);

describe('buildAdoptTaskDraft (AISDLC-1486 AC#1)', () => {
  const existing = (p: string) => p !== 'new/file-added-by-pr.ts';

  it('names the fork PR, head SHA, author and commits, and says to cherry-pick keeping authorship', () => {
    const { fileName, content } = buildAdoptTaskDraft(facts(), 'AISDLC-9001', existing);
    expect(fileName).toBe('AISDLC-9001 - adopt fork PR 2683.md');
    expect(content).toMatch(/^---\nid: AISDLC-9001\n/);
    expect(content).toContain(
      'title: "Adopt fork PR #2683: fix(reference): correct EU AI Act references"',
    );
    expect(content).toContain('- Fork PR: #2683');
    expect(content).toContain(`- Head SHA: \`${HEAD}\``);
    expect(content).toContain('- Author: Tausif Ahmed (@tausif-ahmed-guardian)');
    expect(content).toContain(`\`${C1}\` by Tausif Ahmed <t@users.noreply.github.com>`);
    expect(content).toContain('git fetch origin pull/2683/head');
    expect(content).toContain(`git cherry-pick ${C1} ${HEAD}`);
    expect(content).toContain("keeps each commit's author");
    expect(content).toContain('never pass `--reset-author`');
    expect(content).toContain('supersedes #2683');
    expect(content).toContain('Do not comment on or close #2683');
    expect(content).toContain('## Acceptance Criteria');
    expect(content).toContain('- [ ] #1 ');
  });

  it('lists only existing, plain changed paths as references, plus the adopt doc', () => {
    const { content } = buildAdoptTaskDraft(facts(), 'AISDLC-9001', existing);
    const refs = content.split('references:\n')[1].split('---')[0];
    expect(refs).toBe(
      [
        `  - ${ADOPT_DOC_REL}`,
        '  - reference/src/compliance/mappings.ts',
        '  - conformance/parity/manifest.json',
        '',
      ].join('\n'),
    );
  });

  it('lists every plain changed path in the body so the affected surface is named', () => {
    const { content } = buildAdoptTaskDraft(facts(), 'AISDLC-9001', existing);
    expect(content).toContain('- `new/file-added-by-pr.ts`');
    expect(content).not.toContain('weird path');
    expect(content).toContain(`\`${ADOPT_DOC_REL}\``);
    const none = buildAdoptTaskDraft(facts({ files: [] }), 'AISDLC-9001').content;
    expect(none).toContain('- (none readable)');
  });

  it('flattens untrusted title text to one printable line and caps it', () => {
    const title = 'evil\n## Acceptance Criteria\n- [ ] `rm -rf` <x>' + 'y'.repeat(200);
    const { content } = buildAdoptTaskDraft(facts({ title }), 'AISDLC-9001');
    const line = content.split('\n').find((l) => l.startsWith('title: '))!;
    expect(line).not.toContain('\n');
    expect(line).not.toContain('`');
    expect(line).toContain('...');
    expect(content.match(/^## Acceptance Criteria$/gm)).toHaveLength(1);
  });

  it('falls back to the login when the author has no name', () => {
    const f = facts({ author: { login: 'someone' } });
    expect(buildAdoptTaskDraft(f, 'AISDLC-9001').content).toContain('- Author: @someone');
  });
});

describe('assertAdoptable (AISDLC-1486 AC#2)', () => {
  it('accepts an open fork PR', () => {
    expect(() => assertAdoptable(facts())).not.toThrow();
  });

  it('refuses a PR whose head is in this repository', () => {
    expect(() => assertAdoptable(facts({ isCrossRepository: false }))).toThrow(
      /head is in this repository/,
    );
  });

  it.each(['CLOSED', 'MERGED'])('refuses a %s PR', (state) => {
    expect(() => assertAdoptable(facts({ state }))).toThrow(new RegExp(`is ${state}`));
  });

  it('refuses malformed head SHA, login or commits', () => {
    expect(() => assertAdoptable(facts({ headRefOid: 'abc' }))).toThrow(/not a full commit SHA/);
    expect(() => assertAdoptable(facts({ author: { login: 'a b' } }))).toThrow(/login/);
    expect(() => assertAdoptable(facts({ commits: [] }))).toThrow(/commit list/);
  });
});

describe('protected paths (AISDLC-1486 security review)', () => {
  const withFiles = (paths: string[]) =>
    facts({ files: paths.map((path) => ({ path })), changedFiles: paths.length });

  it.each([
    '.github/workflows/exfil.yml',
    '.ai-sdlc/agent-role.yaml',
    'package.json',
    'pipeline-cli/package.json',
    'pnpm-lock.yaml',
    'ai-sdlc-plugin/agents/developer.md',
    'sub/.github/workflows/x.yml',
    '../escape.ts',
  ])('refuses a PR that changes %s', (path) => {
    expect(() => assertAdoptable(withFiles(['reference/src/a.ts', path]))).toThrow(
      /paths the untrusted-contributor gate protects/,
    );
  });

  it('accepts the motivating case: a manifest outside the allowed types but not protected', () => {
    expect(() =>
      assertAdoptable(withFiles(['reference/src/a.ts', 'conformance/parity/manifest.json'])),
    ).not.toThrow();
  });

  it('refuses when the changed-file list is empty or truncated', () => {
    expect(() => assertAdoptable(facts({ files: [], changedFiles: 0 }))).toThrow(
      /full changed-file list/,
    );
    expect(() => assertAdoptable(facts({ changedFiles: 250 }))).toThrow(/4 of 250/);
  });

  it('uses the caller-supplied protected list', () => {
    expect(() => assertAdoptable(withFiles(['conformance/x.json']), ['conformance/**'])).toThrow(
      /conformance\/x\.json/,
    );
  });

  it('protectedChanges lists matches and unnormalizable paths', () => {
    expect(protectedChanges(['a.ts', '.github/x', 'a\\b.ts'], ['.github/**'])).toEqual([
      '.github/x',
      'a\\b.ts',
    ]);
  });

  it('loadProtectedPaths reads the gate config and falls back to the strict defaults', () => {
    const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
    expect(loadProtectedPaths(repoRoot)).toContain('.github/**');
    expect(loadProtectedPaths('/nowhere')).toContain('.ai-sdlc/**');
  });

  it('the draft tells the developer to stop on a protected path after the cherry-pick', () => {
    const { content } = buildAdoptTaskDraft(facts(), 'AISDLC-9001');
    expect(content).toContain('git diff --name-only origin/main...HEAD');
    expect(content).toMatch(/protectedPaths.*stop before pushing/);
  });
});

describe('readForkPr', () => {
  it('refuses when gh fails or prints non-JSON', () => {
    expect(() => readForkPr(ghDeps('', 1), '/r', 5)).toThrow(/could not read PR #5: boom/);
    expect(() => readForkPr(ghDeps('nope'), '/r', 5)).toThrow(/could not parse/);
  });

  it('tolerates missing fields', () => {
    const f = readForkPr(ghDeps('{}'), '/r', 7);
    expect(f).toMatchObject({
      number: 7,
      state: '',
      commits: [],
      files: [],
      headSha: '',
      changedFiles: -1,
    });
    expect(() => assertAdoptable(f)).toThrow(FileRefusal);
  });
});

describe('writeAdoptDraft', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'adopt-draft-'));
  });
  afterEach(() => removeFixtureDir(dir));

  it('writes the draft to the out directory', () => {
    const p = writeAdoptDraft(dir, 2683, 'AISDLC-9001', ghDeps(ghJson()), join(dir, 'out'));
    expect(p).toBe(join(dir, 'out', 'AISDLC-9001 - adopt fork PR 2683.md'));
    expect(readFileSync(p, 'utf8')).toContain(`Head SHA: \`${HEAD}\``);
  });

  it('writes to a fresh temp directory by default', () => {
    const p = writeAdoptDraft(dir, 2683, 'AISDLC-9001', ghDeps(ghJson()));
    expect(existsSync(p)).toBe(true);
    expect(p.startsWith(dir)).toBe(false);
  });

  it('refuses a bad task id or PR number before reading GitHub', () => {
    const d = ghDeps(ghJson());
    const spy = vi.spyOn(d, 'exec');
    expect(() => writeAdoptDraft(dir, 2683, 'nope', d)).toThrow(/not a task id/);
    expect(() => writeAdoptDraft(dir, 0, 'AISDLC-9001', d)).toThrow(/not a PR number/);
    expect(spy).not.toHaveBeenCalled();
  });

  it('refuses an in-repo PR and writes nothing', () => {
    const out = join(dir, 'out');
    expect(() =>
      writeAdoptDraft(dir, 2683, 'AISDLC-9001', ghDeps(ghJson({ isCrossRepository: false })), out),
    ).toThrow(/head is in this repository/);
    expect(existsSync(out)).toBe(false);
  });
});

describe('cli-file adopt-pr (filing)', () => {
  let root: string;
  let repo: string;
  let ghCalls: string[][];
  let deps: FileDeps;
  const sh = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cli-file-adopt-'));
    const remote = join(root, 'remote.git');
    repo = join(root, 'repo');
    execFileSync('git', ['init', '--bare', '-b', 'main', remote]);
    execFileSync('git', ['clone', remote, repo], { stdio: 'pipe' });
    sh(repo, 'config', 'user.email', 't@t');
    sh(repo, 'config', 'user.name', 't');
    sh(repo, 'checkout', '-b', 'main');
    mkdirSync(join(repo, 'backlog/tasks'), { recursive: true });
    writeFileSync(join(repo, 'backlog/tasks/.keep'), '');
    sh(repo, 'add', '-A');
    sh(repo, 'commit', '-m', 'x');
    sh(repo, 'push', 'origin', 'HEAD:refs/heads/main');
    ghCalls = [];
    deps = {
      exec(cmd, args, cwd) {
        if (cmd === 'gh') {
          ghCalls.push(args);
          if (args[1] === 'view') return { status: 0, stdout: ghJson(), stderr: '' };
          return { status: 0, stdout: 'https://github.com/o/r/pull/9\n', stderr: '' };
        }
        const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
        return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
      },
      drift: () => null,
      dor: () => null,
    };
  });
  afterEach(() => removeFixtureDir(root));

  const run = async (argv: string[]) => {
    const cwd = process.cwd();
    const out: string[] = [];
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation((s) => {
      out.push(String(s));
      return true;
    });
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    process.chdir(repo);
    try {
      return { code: await runFileCli(argv, deps), out };
    } finally {
      process.chdir(cwd);
      spy.mockRestore();
      err.mockRestore();
    }
  };

  it('files the task, opens the filing PR and writes the dispatch brief', async () => {
    const { code, out } = await run([
      'adopt-pr',
      '2683',
      '--id',
      'aisdlc-9001',
      '--pr',
      '--out',
      join(root, 'draft'),
    ]);
    expect(code).toBe(0);
    expect(JSON.parse(out[0])).toMatchObject({
      branch: 'ai-sdlc/file-aisdlc-9001',
      prUrl: 'https://github.com/o/r/pull/9',
    });
    const filed = sh(
      repo,
      'show',
      'origin/ai-sdlc/file-aisdlc-9001:backlog/tasks/AISDLC-9001 - adopt fork PR 2683.md',
    );
    expect(filed).toContain(`Head SHA: \`${HEAD}\``);
    expect(ghCalls.some((c) => c[0] === 'pr' && c[1] === 'create')).toBe(true);
    // Never comments on or closes the fork PR.
    expect(ghCalls.some((c) => ['comment', 'close'].includes(c[1]))).toBe(false);
    const briefs = readdirSync(join(repo, '.ai-sdlc/dispatch/briefs'));
    expect(briefs).toContain('tasks-aisdlc-9001.md');
  });

  it('exits 1 on a closed fork PR and files nothing', async () => {
    deps.exec = (cmd, args) => {
      ghCalls.push(args);
      return { status: 0, stdout: ghJson({ state: 'CLOSED' }), stderr: '' };
    };
    const { code } = await run(['adopt-pr', '2683', '--id', 'AISDLC-9001', '--pr']);
    expect(code).toBe(1);
    expect(ghCalls).toHaveLength(1);
  });
});
