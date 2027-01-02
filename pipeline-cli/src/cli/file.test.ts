import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import Database from 'better-sqlite3';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { appendDecisionEvent, makeOperatorAnsweredEvent } from '../decisions/event-log.js';
import { legacyOpenedEvent as makeDecisionOpenedEvent } from '../__test-helpers/opened-event.js';
import {
  EVENT_LOG_REL,
  EVENTS_DIR_REL,
  FileRefusal,
  assertAscii,
  assertNoDuplicatePairs,
  driftRefusal,
  defaultDeps,
  fileDecision,
  fileRebase,
  fileTask,
  fileTasks,
  removeSourceCopy,
  buildPrCreateArgs,
  closeTask,
  parseLogStrict,
  runFileCli,
  taskIdOf,
  type FileDeps,
} from './file.js';
import { parseBrief } from '../hierarchy/brief-format.js';
import { autoEnqueueFiled } from '../hierarchy/filing-enqueue.js';
import { filingBatchSubject, isFilingSubject } from '../hierarchy/filing-branches.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { CAN_EXEC_TMP } from '../__test-helpers/can-exec-tmp.js';

const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const ev = (decisionId: string, type: string, extra: object = {}) =>
  JSON.stringify({ eventVersion: 'v1', type, ts: 't', decisionId, ...extra });

describe('cli-file', () => {
  let root: string;
  let remote: string;
  let repo: string;
  let ghCalls: string[][];
  let armCalls: string[][];
  let drift: string | null;
  let dor: string | null;
  let deps: FileDeps;

  const commitMain = (file: string, content: string) => {
    mkdirSync(join(repo, file, '..'), { recursive: true });
    writeFileSync(join(repo, file), content);
    sh(repo, 'add', '-A');
    sh(repo, 'commit', '-m', 'x');
    sh(repo, 'push', 'origin', 'HEAD:refs/heads/main');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cli-file-'));
    remote = join(root, 'remote.git');
    repo = join(root, 'repo');
    execFileSync('git', ['init', '--bare', '-b', 'main', remote]);
    execFileSync('git', ['clone', remote, repo], { stdio: 'pipe' });
    sh(repo, 'config', 'user.email', 't@t');
    sh(repo, 'config', 'user.name', 't');
    sh(repo, 'checkout', '-b', 'main');
    commitMain(EVENT_LOG_REL, ev('DEC-0001', 'decision-opened') + '\n');
    ghCalls = [];
    armCalls = [];
    drift = null;
    dor = null;
    deps = {
      exec(cmd, args, cwd) {
        if (cmd === process.execPath) {
          armCalls.push(args);
          return { status: 0, stdout: '', stderr: '' };
        }
        if (cmd === 'gh') {
          ghCalls.push(args);
          if (args[1] === 'view' && args.includes('state')) {
            return { status: 0, stdout: '{"state":"OPEN"}', stderr: '' };
          }
          if (args[1] === 'list') {
            return {
              status: 0,
              stdout: JSON.stringify([{ number: 1, url: 'https://github.com/o/r/pull/1' }]),
              stderr: '',
            };
          }
          return { status: 0, stdout: 'https://github.com/o/r/pull/1\n', stderr: '' };
        }
        const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
        return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
      },
      drift: () => drift,
      dor: () => dor,
      pushWithoutPr: true,
    };
  });

  afterEach(() => removeFixtureDir(root));

  const writeTask = (name = 'aisdlc-900 - thing.md') => {
    mkdirSync(join(repo, 'backlog/tasks'), { recursive: true });
    const p = join('backlog/tasks', name);
    writeFileSync(join(repo, p), '---\nid: AISDLC-900\n---\nbody\n');
    return p;
  };

  it('AISDLC-1732: the filing commit trailer names no model and can be turned off', () => {
    fileTask(repo, writeTask(), { pr: true, brief: false }, deps);
    const message = (ref: string) => sh(remote, 'log', '-1', '--format=%B', ref);
    const branches = () =>
      sh(remote, 'for-each-ref', '--format=%(refname)', 'refs/heads/ai-sdlc').split('\n');
    const first = branches()[0];
    expect(message(first)).toContain('Co-Authored-By: Claude <noreply@anthropic.com>');

    commitMain('.ai-sdlc/agent-role.yaml', 'spec:\n  governance:\n    commitAttribution: false\n');
    mkdirSync(join(repo, 'backlog/tasks'), { recursive: true });
    const p = join('backlog/tasks', 'aisdlc-901 - other.md');
    writeFileSync(join(repo, p), '---\nid: AISDLC-901\n---\nbody\n');
    fileTask(repo, p, { pr: true, brief: false }, deps);
    const second = branches().find((b) => b !== first) as string;
    expect(message(second)).not.toContain('Co-Authored-By');
  });

  it('AISDLC-860: refuses an id already on origin/main in any case, tasks or completed', () => {
    commitMain('backlog/completed/AISDLC-900 - old.md', '---\nid: AISDLC-900\n---\n');
    const p = writeTask();
    expect(() => fileTask(repo, p, { pr: true }, deps)).toThrow(/already exists on origin\/main/);
    expect(ghCalls).toHaveLength(0);
  });

  it('AISDLC-860: refuses a filename differing only in case', () => {
    commitMain('backlog/tasks/AISDLC-900 - THING.md', '---\nid: AISDLC-900\n---\n');
    const p = writeTask('aisdlc-900 - thing.md');
    expect(() => fileTask(repo, p, { pr: true }, deps)).toThrow(FileRefusal);
  });

  describe('AISDLC-921 --update', () => {
    it('without --update an existing id is still refused', () => {
      commitMain('backlog/tasks/aisdlc-900 - thing.md', '---\nid: AISDLC-900\n---\nold\n');
      expect(() => fileTask(repo, writeTask(), { pr: true }, deps)).toThrow(
        /already exists on origin\/main/,
      );
    });

    it('with --update an id not on main is refused', () => {
      expect(() => fileTask(repo, writeTask(), { pr: true, update: true }, deps)).toThrow(
        /--update needs task id AISDLC-900 to exist/,
      );
      expect(ghCalls).toHaveLength(0);
    });

    it('with --update an existing id is edited on a branch from main and a PR opens', () => {
      commitMain('backlog/tasks/aisdlc-900 - thing.md', '---\nid: AISDLC-900\n---\nold\n');
      const p = writeTask();
      const r = fileTask(repo, p, { pr: true, brief: false, update: true }, deps);
      expect(r.branch).toBe('ai-sdlc/update-aisdlc-900');
      expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
      expect(sh(remote, 'show', `${r.branch}:backlog/tasks/aisdlc-900 - thing.md`)).toContain(
        'body',
      );
      expect(sh(remote, 'log', '-1', '--format=%s', r.branch)).toBe(
        'chore(docs): update backlog task AISDLC-900 (AISDLC-900)',
      );
    });

    it('AISDLC-1477: a repeat --update after a merged update PR pushes the lowest free -<n>', () => {
      commitMain('backlog/tasks/aisdlc-900 - thing.md', '---\nid: AISDLC-900\n---\nold\n');
      const stale = (branch: string) => {
        sh(repo, 'checkout', '-q', '--orphan', `stale-${branch.split('/').pop()}`);
        sh(repo, 'commit', '-q', '--allow-empty', '-m', 'merged update');
        sh(repo, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
        sh(repo, 'checkout', '-q', 'main');
      };
      stale('ai-sdlc/update-aisdlc-900');
      const r = fileTask(repo, writeTask(), { pr: true, brief: false, update: true }, deps);
      expect(r.branch).toBe('ai-sdlc/update-aisdlc-900-2');
      expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
      expect(sh(remote, 'log', '-1', '--format=%s', r.branch)).toBe(
        'chore(docs): update backlog task AISDLC-900 (AISDLC-900)',
      );
      stale('ai-sdlc/update-aisdlc-900-3');
      const again = fileTask(repo, writeTask(), { pr: true, brief: false, update: true }, deps);
      expect(again.branch).toBe('ai-sdlc/update-aisdlc-900-4');
    });

    it('AISDLC-1477: --update refuses when origin cannot be listed', () => {
      commitMain('backlog/tasks/aisdlc-900 - thing.md', '---\nid: AISDLC-900\n---\nold\n');
      const inner = deps.exec;
      const broken: FileDeps = {
        ...deps,
        exec(cmd, args, cwd) {
          if (cmd === 'git' && args[0] === 'ls-remote' && args[1] === '--heads')
            return { status: 128, stdout: '', stderr: 'no remote' };
          return inner(cmd, args, cwd);
        },
      };
      expect(() =>
        fileTask(repo, writeTask(), { pr: true, brief: false, update: true }, broken),
      ).toThrow(/git ls-remote failed: no remote/);
    });

    it('with --update the drift and DoR checks still run', () => {
      commitMain('backlog/tasks/aisdlc-900 - thing.md', '---\nid: AISDLC-900\n---\nold\n');
      const p = writeTask();
      drift = 'backlog-drift: bad ref';
      expect(() => fileTask(repo, p, { pr: true, update: true }, deps)).toThrow(/backlog-drift/);
      drift = null;
      dor = 'dor: not ready';
      expect(() => fileTask(repo, p, { pr: true, update: true }, deps)).toThrow(FileRefusal);
    });
  });

  it('files a task: branch fast-forward pushed and PR opened', () => {
    const p = writeTask();
    const r = fileTask(repo, p, { pr: true }, deps);
    expect(r.branch).toBe('ai-sdlc/file-aisdlc-900');
    expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
    expect(sh(remote, 'log', '-1', '--format=%s', r.branch)).toBe(
      'chore(docs): file backlog task AISDLC-900 (AISDLC-900)',
    );
    const title = ghCalls[0][ghCalls[0].indexOf('--title') + 1];
    expect(title.endsWith('(AISDLC-900)')).toBe(true);
    expect(ghCalls[0]).not.toContain('--draft');
  });

  describe('AISDLC-1495 knowledge citation warning', () => {
    const indexIds = (ids: string[]) => {
      mkdirSync(join(repo, '.ai-sdlc'), { recursive: true });
      const db = new Database(join(repo, '.ai-sdlc/context-index.db'));
      db.exec('CREATE TABLE entries (id TEXT PRIMARY KEY)');
      for (const id of ids) db.prepare('INSERT INTO entries VALUES (?)').run(id);
      db.close();
    };
    const warnings = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('cites no knowledge'));

    it('warns once, naming the file, and still files the task', () => {
      indexIds(['rfc-rfc-0053']);
      const p = writeTask();
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      const r = fileTask(repo, p, { pr: true, brief: false }, deps);
      expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
      const w = warnings(err);
      err.mockRestore();
      expect(w).toHaveLength(1);
      expect(w[0]).toContain(p);
    });

    it('stays quiet when the task cites an entry id, or the index is missing', () => {
      const p = writeTask();
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      fileTask(repo, p, { pr: false, brief: false }, deps);
      expect(warnings(err)).toHaveLength(0);
      indexIds(['rfc-rfc-0053']);
      mkdirSync(join(repo, 'backlog/tasks'), { recursive: true });
      const q = join('backlog/tasks', 'aisdlc-901 - cited.md');
      writeFileSync(join(repo, q), '---\nid: AISDLC-901\n---\n## Context\n- rfc-rfc-0053\n');
      fileTask(repo, q, { pr: false, brief: false }, deps);
      expect(warnings(err)).toHaveLength(0);
      err.mockRestore();
    });

    it('warns for a newly opened decision, not for an answer', () => {
      indexIds(['rfc-rfc-0053']);
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      const opened = {
        eventVersion: 'v1',
        type: 'decision-opened',
        ts: 't',
        decisionId: 'DEC-0005',
        summary: 'pick one',
        options: [{ id: 'a' }],
      };
      fileDecision(repo, 'DEC-0005', { taskId: 'X-1', pr: false, events: [opened] }, deps);
      const w = warnings(err);
      expect(w).toHaveLength(1);
      expect(w[0]).toContain('decision DEC-0005');
      commitMain(EVENT_LOG_REL, JSON.stringify({ ...opened, decisionId: 'DEC-0006' }) + '\n');
      const answered = {
        eventVersion: 'v1',
        type: 'operator-answered',
        ts: 't',
        decisionId: 'DEC-0006',
        chosenOptionId: 'a',
        by: 'planner',
      };
      fileDecision(repo, 'DEC-0006', { taskId: 'X-1', pr: false, events: [answered] }, deps);
      expect(warnings(err)).toHaveLength(1);
      err.mockRestore();
    });
  });

  describe('AISDLC-950 post-push cleanup of the source copy', () => {
    it('removes an untracked source identical to the committed copy', () => {
      const p = writeTask();
      fileTask(repo, p, { pr: true, brief: false }, deps);
      expect(existsSync(join(repo, p))).toBe(false);
    });

    it('keeps a tracked source and says why', () => {
      const p = writeTask();
      sh(repo, 'add', '--', p);
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(removeSourceCopy(deps, repo, join(repo, p), p, 'main')).toBe(false);
      expect(existsSync(join(repo, p))).toBe(true);
      expect(String(err.mock.calls[0][0])).toContain('tracked');
      err.mockRestore();
    });

    it('keeps a source that differs from the committed copy', () => {
      const p = writeTask();
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      const diverging: FileDeps = {
        ...deps,
        exec(cmd, args, cwd) {
          if (cmd === 'git' && args[0] === 'show')
            return { status: 0, stdout: 'other', stderr: '' };
          return deps.exec(cmd, args, cwd);
        },
      };
      expect(removeSourceCopy(diverging, repo, join(repo, p), p, 'main')).toBe(false);
      expect(existsSync(join(repo, p))).toBe(true);
      expect(String(err.mock.calls[0][0])).toContain('differs');
      err.mockRestore();
    });

    it('keeps a source the branch cannot supply', () => {
      const p = writeTask();
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(removeSourceCopy(deps, repo, join(repo, p), p, 'no-such-branch')).toBe(false);
      expect(String(err.mock.calls[0][0])).toContain('cannot read');
      err.mockRestore();
    });

    it('returns false when the source is already gone', () => {
      expect(removeSourceCopy(deps, repo, join(repo, 'backlog/tasks/gone.md'), 'x', 'main')).toBe(
        false,
      );
    });
  });

  it('AISDLC-878: the gh pr create argv never contains --draft', () => {
    const args = buildPrCreateArgs({ branch: 'ai-sdlc/file-x', subject: 's', prBody: 'b' });
    expect(args.slice(0, 2)).toEqual(['pr', 'create']);
    expect(args).not.toContain('--draft');
    expect(args.join(' ')).not.toMatch(/draft/i);
  });

  describe('auto-brief (AISDLC-930)', () => {
    const briefPath = () => join(repo, '.ai-sdlc/dispatch/briefs/tasks-aisdlc-900.md');
    const writeFm = (extra: string) => {
      mkdirSync(join(repo, 'backlog/tasks'), { recursive: true });
      const p = 'backlog/tasks/aisdlc-900 - thing.md';
      writeFileSync(join(repo, p), `---\nid: AISDLC-900\npriority: low\n${extra}---\nbody\n`);
      return p;
    };

    it('writes a one-entry brief with --pr', () => {
      fileTask(repo, writeFm(''), { pr: true }, deps);
      const text = readFileSync(briefPath(), 'utf8');
      expect(text).toContain('task: AISDLC-900');
      expect(text).toContain('wave: 1');
      expect(text).toContain('priority: 3');
    });

    it('--fixes-pr writes fixesPr and the PR head branch into the entry (AISDLC-1054)', () => {
      const withView: FileDeps = {
        ...deps,
        exec(cmd, args, cwd) {
          if (cmd === 'gh' && args[1] === 'view') {
            return { status: 0, stdout: '{"headRefName":"feat/the-pr"}', stderr: '' };
          }
          return deps.exec(cmd, args, cwd);
        },
      };
      fileTask(repo, writeFm(''), { pr: true, fixesPr: 1907 }, withView);
      const text = readFileSync(briefPath(), 'utf8');
      expect(text).toContain('fixesPr: 1907');
      expect(text).toContain('prHeadRef: feat/the-pr');
    });

    it('--fixes-pr refuses when the PR head branch cannot be read', () => {
      const noView: FileDeps = {
        ...deps,
        exec(cmd, args, cwd) {
          if (cmd === 'gh' && args[1] === 'view') return { status: 1, stdout: '', stderr: 'no' };
          return deps.exec(cmd, args, cwd);
        },
      };
      expect(() => fileTask(repo, writeFm(''), { pr: true, fixesPr: 5 }, noView)).toThrow(
        /could not read the head branch of PR #5/,
      );
    });

    const viewDeps = (out: string): FileDeps => ({
      ...deps,
      exec(cmd, args, cwd) {
        if (cmd === 'gh' && args[1] === 'view') return { status: 0, stdout: out, stderr: '' };
        return deps.exec(cmd, args, cwd);
      },
    });

    it('--fixes-pr refuses a fork PR (AISDLC-1070)', () => {
      const d = viewDeps('{"headRefName":"f","isCrossRepository":true}');
      expect(() => fileTask(repo, writeFm(''), { pr: true, fixesPr: 5 }, d)).toThrow(
        /another repository/,
      );
    });

    it('--fixes-pr refuses a protected head branch (AISDLC-1070)', () => {
      const d = viewDeps('{"headRefName":"main"}');
      expect(() => fileTask(repo, writeFm(''), { pr: true, fixesPr: 5 }, d)).toThrow(
        /is protected/,
      );
    });

    it('--no-brief and a plain (no --pr) filing write none', () => {
      fileTask(repo, writeFm(''), { pr: true, brief: false }, deps);
      expect(existsSync(briefPath())).toBe(false);
    });

    it('writes none without --pr', () => {
      fileTask(repo, writeFm(''), { pr: false }, deps);
      expect(existsSync(briefPath())).toBe(false);
    });

    it('writes none for a task whose every path is blocked, prints why, still opens the PR (AISDLC-1482)', () => {
      mkdirSync(join(repo, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(repo, '.ai-sdlc/agent-role.yaml'),
        "spec:\n  constraints:\n    blockedPaths:\n      - '.ai-sdlc/reviews/**'\n      - 'scripts/verify-attestation.mjs'\n",
      );
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const r = fileTask(
          repo,
          writeFm(
            'references:\n  - .ai-sdlc/reviews/a/b.json\ncreates:\n  - scripts/verify-attestation.mjs\n',
          ),
          { pr: true },
          deps,
        );
        expect(r.branch).toBe('ai-sdlc/file-aisdlc-900');
        expect(existsSync(briefPath())).toBe(false);
        const line = err.mock.calls
          .map((c) => String(c[0]))
          .find((l) => l.includes('blockedPaths'));
        expect(line).toContain('AISDLC-900');
        expect(line).toContain('.ai-sdlc/reviews/a/b.json, scripts/verify-attestation.mjs');
        expect(line).toContain('dispatchable: false');
        sh(remote, 'branch', '-D', 'ai-sdlc/file-aisdlc-900');
        fileTask(
          repo,
          writeFm('references:\n  - .ai-sdlc/reviews/a/b.json\n  - docs/x.md\n'),
          { pr: true },
          deps,
        );
        expect(existsSync(briefPath())).toBe(true);
      } finally {
        err.mockRestore();
      }
    });

    it('writes none for dispatchable: false or blocked.reason', () => {
      fileTask(repo, writeFm('dispatchable: false\n'), { pr: true }, deps);
      expect(existsSync(briefPath())).toBe(false);
      sh(remote, 'branch', '-D', 'ai-sdlc/file-aisdlc-900');
      fileTask(repo, writeFm('blocked:\n  reason: hold\n'), { pr: true }, deps);
      expect(existsSync(briefPath())).toBe(false);
    });
  });

  describe('brief goes to the board of the main checkout (AISDLC-1994)', () => {
    const briefs = (dir: string) => join(dir, '.ai-sdlc/dispatch/briefs');
    let wt: string;
    let lines: string[];
    beforeEach(() => {
      wt = join(repo, '.worktrees/evidence');
      sh(repo, 'worktree', 'add', '--detach', wt, 'main');
      lines = [];
      vi.spyOn(console, 'error').mockImplementation((m: unknown) => {
        lines.push(String(m));
      });
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });
    const task = (dir: string, n: number, extra = '') => {
      mkdirSync(join(dir, 'backlog/tasks'), { recursive: true });
      const p = `backlog/tasks/aisdlc-${n} - thing.md`;
      writeFileSync(join(dir, p), `---\nid: AISDLC-${n}\n${extra}---\nbody\n`);
      return p;
    };
    const briefLine = () => lines.find((l) => l.includes('brief'));
    const mainBrief = (name: string) => join(briefs(realpathSync(repo)), `${name}.md`);

    it('writes it under the main checkout from a linked worktree and names the path', () => {
      fileTask(wt, task(wt, 900), { pr: true }, deps);
      expect(existsSync(mainBrief('tasks-aisdlc-900'))).toBe(true);
      expect(existsSync(briefs(wt))).toBe(false);
      expect(briefLine()).toBe(`[cli-file] brief: ${mainBrief('tasks-aisdlc-900')}`);
    });

    it('does the same for --fixes-pr and keeps fixesPr and prHeadRef', () => {
      const view: FileDeps = {
        ...deps,
        exec(cmd, args, cwd) {
          if (cmd === 'gh' && args[1] === 'view') {
            return { status: 0, stdout: '{"headRefName":"feat/the-pr"}', stderr: '' };
          }
          return deps.exec(cmd, args, cwd);
        },
      };
      fileTask(wt, task(wt, 900), { pr: true, fixesPr: 4582 }, view);
      const [entry] = parseBrief(readFileSync(mainBrief('tasks-aisdlc-900'), 'utf8')).entries;
      expect(entry).toMatchObject({ fixesPr: 4582, prHeadRef: 'feat/the-pr' });
      expect(existsSync(briefs(wt))).toBe(false);
    });

    it('does the same for a batch filing', () => {
      fileTasks(wt, [task(wt, 900), task(wt, 901)], { pr: true }, deps);
      const dest = mainBrief('tasks-aisdlc-900-batch-2');
      expect(parseBrief(readFileSync(dest, 'utf8')).entries.map((e) => e.task)).toEqual([
        'AISDLC-900',
        'AISDLC-901',
      ]);
      expect(existsSync(briefs(wt))).toBe(false);
      expect(briefLine()).toBe(`[cli-file] brief: ${dest}`);
    });

    it('keeps the path when run from the main checkout', () => {
      fileTask(repo, task(repo, 900), { pr: true }, deps);
      const dest = join(repo, '.ai-sdlc/dispatch/briefs/tasks-aisdlc-900.md');
      expect(existsSync(dest)).toBe(true);
      expect(briefLine()?.endsWith('.ai-sdlc/dispatch/briefs/tasks-aisdlc-900.md')).toBe(true);
    });

    it.each([
      ['--no-brief', { pr: true, brief: false }, '', /no brief written: --no-brief/],
      ['a held task', { pr: true }, 'dispatchable: false\n', /no brief written: no task is/],
    ])('says why no brief was written for %s', (_name, opts, extra, why) => {
      fileTask(wt, task(wt, 900, extra), opts, deps);
      expect(briefLine()).toMatch(why);
    });

    it('says why for --no-brief and for a held batch', () => {
      fileTasks(wt, [task(wt, 900), task(wt, 901)], { pr: true, brief: false }, deps);
      expect(briefLine()).toBe('[cli-file] no brief written: --no-brief');
      lines = [];
      const held = 'dispatchable: false\n';
      fileTasks(wt, [task(wt, 902, held), task(wt, 903, held)], { pr: true }, deps);
      expect(briefLine()).toMatch(/no brief written: no task is dispatchable/);
    });

    it('says why when a brief of that name already exists', () => {
      const dest = mainBrief('tasks-aisdlc-900');
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, 'kept\n');
      fileTask(wt, task(wt, 900), { pr: true }, deps);
      expect(briefLine()).toBe(`[cli-file] no brief written: ${dest} already exists`);
      expect(readFileSync(dest, 'utf8')).toBe('kept\n');
    });
  });

  describe('local filing branch cleanup (AISDLC-1221)', () => {
    it('removes worktree and branch after push and gh pr create', () => {
      const calls: string[] = [];
      const rec: FileDeps = {
        ...deps,
        exec(cmd, args, cwd) {
          calls.push(`${cmd} ${args.join(' ')}`);
          return deps.exec(cmd, args, cwd);
        },
      };
      const r = fileTask(repo, writeTask(), { pr: true }, rec);
      expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
      const idx = (needle: string) => calls.findIndex((c) => c.startsWith(needle));
      expect(idx('git worktree remove')).toBeGreaterThan(idx('gh pr create'));
      expect(idx('git branch -D')).toBeGreaterThan(idx('git worktree remove'));
      expect(idx('gh pr create')).toBeGreaterThan(idx('git push'));
      expect(sh(repo, 'branch', '--list', 'ai-sdlc/file-aisdlc-900')).toBe('');
      expect(existsSync(join(repo, '.worktrees/file-aisdlc-900'))).toBe(false);
      expect(sh(remote, 'branch', '--list', 'ai-sdlc/file-aisdlc-900')).toContain(
        'ai-sdlc/file-aisdlc-900',
      );
    });

    it('keeps the branch with one warning when the remote sha differs', () => {
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      const diverged: FileDeps = {
        ...deps,
        exec(cmd, args, cwd) {
          if (cmd === 'git' && args[0] === 'ls-remote')
            return { status: 0, stdout: 'deadbeef\trefs/heads/x\n', stderr: '' };
          return deps.exec(cmd, args, cwd);
        },
      };
      fileTask(repo, writeTask(), { pr: true }, diverged);
      expect(sh(repo, 'branch', '--list', 'ai-sdlc/file-aisdlc-900')).toContain('file-aisdlc-900');
      const warnings = err.mock.calls.filter((c) => String(c[0]).includes('differs'));
      expect(warnings).toHaveLength(1);
      err.mockRestore();
    });

    it('a second filing for the same id is not refused', () => {
      fileTask(repo, writeTask(), { pr: true }, deps);
      sh(remote, 'branch', '-D', 'ai-sdlc/file-aisdlc-900');
      expect(() => fileTask(repo, writeTask(), { pr: true }, deps)).not.toThrow();
      expect(sh(repo, 'branch', '--list', 'ai-sdlc/file-aisdlc-900')).toBe('');
    });
  });

  it('files without a PR when --pr is absent', () => {
    const r = fileTask(repo, writeTask(), { pr: false }, deps);
    expect(r.prUrl).toBeNull();
    expect(ghCalls).toHaveLength(0);
  });

  it('refuses non-ASCII filenames, drift and DoR findings before committing', () => {
    expect(() => fileTask(repo, writeTask('aisdlc-901 - café.md'), { pr: true }, deps)).toThrow(
      /non-ASCII/,
    );
    const p = writeTask();
    drift = 'backlog-drift: missing file';
    expect(() => fileTask(repo, p, { pr: true }, deps)).toThrow(/backlog-drift/);
    drift = null;
    dor = 'DoR: not ready';
    expect(() => fileTask(repo, p, { pr: true }, deps)).toThrow(FileRefusal);
    dor = 'DoR: DoR upstream-OQ gate blocked: RFC-0061: 1 unresolved OQ(s): ### OQ-2';
    expect(() => fileTask(repo, p, { pr: true }, deps)).toThrow(/RFC-0061: 1 unresolved OQ/);
    expect(sh(remote, 'branch', '--list')).not.toContain('file-aisdlc-900');
  });

  it.each([
    ['aisdlc-901 - fix: a.md', /remove :;/],
    ['aisdlc-901 - <a> "b" |c| d?*\\.md', /remove < > " \| \? \* \\;/],
    ['aisdlc-901 - a.md.', /remove the trailing space or dot; rename it to .*a\.md\)/],
    ['aisdlc-901 - a.md ', /remove the trailing space or dot/],
  ])('AISDLC-1688: refuses %j before any branch exists', (name, re) => {
    const p = writeTask(name);
    expect(() => fileTask(repo, p, { pr: true }, deps)).toThrow(re);
    expect(sh(repo, 'branch', '--list', 'ai-sdlc/*')).toBe('');
    expect(sh(remote, 'branch', '--list')).not.toContain('file-');
    expect(ghCalls).toHaveLength(0);
  });

  it('AISDLC-931: files a task written outside the repo, parent tree untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scratch-'));
    const src = join(dir, 'aisdlc-931 - ext.md');
    writeFileSync(src, '---\nid: AISDLC-931\n---\nbody\n');
    const r = fileTask(repo, src, { pr: true }, deps);
    expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
    expect(sh(remote, 'show', `${r.branch}:backlog/tasks/aisdlc-931 - ext.md`)).toContain('body');
    expect(sh(repo, 'status', '--porcelain', '--', 'backlog')).toBe('');
    removeFixtureDir(dir);
  });

  it('AISDLC-931: refuses an external source whose basename exists on main, naming the path', () => {
    commitMain('backlog/completed/aisdlc-931 - ext.md', '---\nid: AISDLC-931\n---\n');
    const dir = mkdtempSync(join(tmpdir(), 'scratch-'));
    const src = join(dir, 'aisdlc-931 - ext.md');
    writeFileSync(src, '---\nid: AISDLC-931\n---\n');
    expect(() => fileTask(repo, src, { pr: true }, deps)).toThrow(
      /backlog\/completed\/aisdlc-931 - ext\.md/,
    );
    removeFixtureDir(dir);
  });

  it('AISDLC-931: refuses a non-.md source', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scratch-'));
    const src = join(dir, 'aisdlc-931 - ext.txt');
    writeFileSync(src, 'x');
    expect(() => fileTask(repo, src, { pr: true }, deps)).toThrow(/\.md/);
    removeFixtureDir(dir);
  });

  it('AISDLC-931: still refuses a missing external source', () => {
    expect(() => fileTask(repo, '/nonexistent-dir/aisdlc-931 - x.md', { pr: false }, deps)).toThrow(
      /not found/,
    );
  });

  it('refuses a missing task file', () => {
    expect(() => fileTask(repo, 'backlog/tasks/aisdlc-5 - no.md', { pr: false }, deps)).toThrow(
      /not found/,
    );
  });

  it('files a decision with an answer appended', () => {
    const r = fileDecision(
      repo,
      'DEC-0002',
      { taskId: 'AISDLC-801', answer: 'a', rationale: 'why', pr: true },
      withOptions(),
    );
    expect(r.branch).toMatch(/^ai-sdlc\/file-dec-0002-answer-\d{4}$/);
    const log = sh(remote, 'show', `${r.branch}:${EVENT_LOG_REL}`);
    expect(log).toContain('"operator-answered"');
    expect(log).toContain('"rationale":"why"');
    expect(ghCalls[0][ghCalls[0].indexOf('--title') + 1]).toMatch(/\(AISDLC-801\)$/);
  });

  describe('in-memory events (AISDLC-1161)', () => {
    const answered = (decisionId: string, opt: string) => ({
      eventVersion: 'v1',
      type: 'operator-answered',
      ts: 't',
      decisionId,
      chosenOptionId: opt,
      by: 'planner',
    });
    const opened = (extra: object = {}) => ev('DEC-0001', 'decision-opened', extra) + '\n';
    const file = (events: Array<Record<string, unknown>>, id = 'DEC-0001') =>
      fileDecision(repo, id, { taskId: 'X-1', pr: false, events }, deps);

    it('AISDLC-1765: a stand-in record needs options; new options become the valid ones', () => {
      commitMain(
        EVENT_LOG_REL,
        opened({
          source: 'rfc-open-question',
          scope: 'rfc:RFC-9001',
          summary: 's',
          options: [
            { id: 'opt-answer', description: 'A' },
            { id: 'opt-defer', description: 'D' },
          ],
        }),
      );
      const research = (extra: object) => ({
        eventVersion: 'v1',
        type: 'research-recommendation',
        ts: 't',
        decisionId: 'DEC-0001',
        reason: 'r',
        ...extra,
      });
      const attach = (event: Record<string, unknown>) =>
        fileDecision(
          repo,
          'DEC-0001',
          { taskId: 'X-1', pr: false, events: [event], requireOpen: true },
          deps,
        );
      expect(() => attach(research({ recommendedOptionId: 'opt-defer' }))).toThrow(
        /no real options yet/,
      );
      const options = [{ id: 'x', description: 'X' }];
      const r = attach(research({ recommendedOptionId: 'x', options }));
      expect(sh(remote, 'show', `${r.branch}:${EVENT_LOG_REL}`)).toContain('"options"');
    });

    it('AISDLC-1452: commits the evidence ledger in the same filing branch', () => {
      commitMain(EVENT_LOG_REL, opened({ options: [{ id: 'a' }] }));
      const rel = '.ai-sdlc/decisions/evidence/DEC-0001.json';
      const r = fileDecision(
        repo,
        'DEC-0001',
        {
          taskId: 'X-1',
          pr: false,
          events: [answered('DEC-0001', 'a')],
          files: [{ rel, content: '{"ledger":1}' }],
        },
        deps,
      );
      expect(sh(remote, 'show', `${r.branch}:${rel}`)).toBe('{"ledger":1}');
      expect(sh(remote, 'show', `${r.branch}:${EVENT_LOG_REL}`)).toContain('"operator-answered"');
    });

    it('files an answer for a decision-opened only on origin/main; parent store untouched', () => {
      commitMain(EVENT_LOG_REL, opened({ options: [{ id: 'a' }] }));
      const r = file([answered('DEC-0001', 'a')]);
      expect(sh(remote, 'show', `${r.branch}:${EVENT_LOG_REL}`)).toContain('"operator-answered"');
      expect(sh(repo, 'status', '--porcelain', '--', '.ai-sdlc')).toBe('');
    });

    it('AISDLC-1249 AC-1: add then answer use different branches', () => {
      const openedEv = {
        eventVersion: 'v1',
        type: 'decision-opened',
        ts: 't',
        decisionId: 'DEC-0007',
        options: [{ id: 'a' }],
        by: 'planner',
      };
      const add = fileDecision(
        repo,
        'DEC-0007',
        { taskId: 'X-1', pr: true, events: [openedEv] },
        deps,
      );
      // the add PR merged; GitHub left its branch on origin
      commitMain(
        EVENT_LOG_REL,
        `${ev('DEC-0001', 'decision-opened')}\n${JSON.stringify(openedEv)}\n`,
      );
      const ans = fileDecision(
        repo,
        'DEC-0007',
        { taskId: 'X-1', pr: true, events: [answered('DEC-0007', 'a')] },
        deps,
      );
      expect(add.branch).toMatch(/^ai-sdlc\/file-dec-0007-add-\d{4}$/);
      expect(ans.branch).toMatch(/^ai-sdlc\/file-dec-0007-answer-\d{4}$/);
      expect(ans.branch).not.toBe(add.branch);
    });

    it('AISDLC-1249 AC-2: a rejected push reports the push stderr and never runs gh pr create', () => {
      commitMain(EVENT_LOG_REL, opened({ options: [{ id: 'a' }] }));
      const rejecting: FileDeps = {
        ...deps,
        exec(cmd, args, cwd) {
          if (cmd === 'git' && args[0] === 'push') {
            return { status: 1, stdout: '', stderr: '! [rejected] (non-fast-forward)' };
          }
          return deps.exec(cmd, args, cwd);
        },
      };
      expect(() =>
        fileDecision(
          repo,
          'DEC-0001',
          { taskId: 'X-1', pr: true, events: [answered('DEC-0001', 'a')] },
          rejecting,
        ),
      ).toThrow(/failed: ! \[rejected\] \(non-fast-forward\)/);
      expect(ghCalls).toHaveLength(0);
    });

    describe('AISDLC-1388 answer on an open add filing PR', () => {
      const openedEv = {
        eventVersion: 'v1',
        type: 'decision-opened',
        ts: 't',
        decisionId: 'DEC-0007',
        options: [{ id: 'a' }],
        by: 'planner',
      };
      type ExecList = () => { status: number; stdout: string; stderr: string };
      const withList = (list: ExecList): FileDeps => ({
        ...deps,
        exec(cmd, args, cwd) {
          if (cmd === 'gh' && args[1] === 'list') {
            ghCalls.push(args);
            return list();
          }
          return deps.exec(cmd, args, cwd);
        },
      });
      const url = 'https://github.com/o/r/pull/1';

      it('appends the answer to the add branch and reports its PR', () => {
        const add = fileDecision(
          repo,
          'DEC-0007',
          { taskId: 'X-1', pr: true, events: [openedEv] },
          deps,
        );
        const d = withList(() => ({
          status: 0,
          stdout: JSON.stringify([
            { number: 2, url: 'https://github.com/o/r/pull/2', headRefName: 'ai-sdlc/other' },
            { number: 1, url, headRefName: add.branch },
          ]),
          stderr: '',
        }));
        ghCalls = [];
        const ans = fileDecision(
          repo,
          'DEC-0007',
          { taskId: 'X-1', pr: true, events: [answered('DEC-0007', 'a')] },
          d,
        );
        expect(ans).toEqual({ branch: add.branch, prUrl: url });
        const log = sh(remote, 'show', `${add.branch}:${EVENT_LOG_REL}`);
        expect(log).toContain('"decision-opened"');
        expect(log).toContain('"operator-answered"');
        expect(sh(remote, 'rev-list', '--count', `main..${add.branch}`)).toBe('2');
        expect(sh(remote, 'branch', '--list', 'ai-sdlc/file-dec-0007-answer-*')).toBe('');
        expect(ghCalls.filter((a) => a[1] === 'create')).toHaveLength(0);
        expect(sh(repo, 'branch', '--list', 'ai-sdlc/file-dec-0007-answer-*')).toBe('');
        // a second answer on the same branch is a duplicate pair
        expect(() =>
          fileDecision(
            repo,
            'DEC-0007',
            { taskId: 'X-1', pr: true, events: [answered('DEC-0007', 'a')] },
            d,
          ),
        ).toThrow(/duplicate/);
      });

      describe('AISDLC-1499 add PR state is read again after the push', () => {
        const addThenList = () => {
          const add = fileDecision(
            repo,
            'DEC-0007',
            { taskId: 'X-1', pr: true, events: [openedEv] },
            deps,
          );
          const listed = withList(() => ({
            status: 0,
            stdout: JSON.stringify([{ number: 1, url, headRefName: add.branch }]),
            stderr: '',
          }));
          ghCalls = [];
          return { add, listed };
        };
        // Squash-merges the add branch into main and deletes it, like the merge on GitHub.
        const mergeAdd = (branch: string) => {
          sh(repo, 'fetch', 'origin');
          sh(repo, 'merge', '--squash', `origin/${branch}`);
          sh(repo, 'commit', '-m', 'squash add');
          sh(repo, 'push', 'origin', 'HEAD:refs/heads/main');
          sh(repo, 'push', 'origin', `:refs/heads/${branch}`);
        };
        const hooked = (
          inner: FileDeps,
          branch: string,
          o: {
            state: ReturnType<ExecList>;
            before?: () => void;
            after?: () => void;
            failDelete?: boolean;
          },
        ): FileDeps => ({
          ...inner,
          exec(cmd, args, cwd) {
            if (cmd === 'gh' && args[1] === 'view') {
              ghCalls.push(args);
              return o.state;
            }
            if (cmd === 'git' && args[0] === 'push') {
              if (o.failDelete && args.includes(`:refs/heads/${branch}`)) {
                return { status: 1, stdout: '', stderr: 'delete denied' };
              }
              if (args.includes(`HEAD:refs/heads/${branch}`)) {
                o.before?.();
                const r = inner.exec(cmd, args, cwd);
                o.after?.();
                return r;
              }
            }
            return inner.exec(cmd, args, cwd);
          },
        });
        const stateOf = (state: string) => ({
          status: 0,
          stdout: JSON.stringify({ state }),
          stderr: '',
        });
        const answer = (d: FileDeps, pr = true) =>
          fileDecision(
            repo,
            'DEC-0007',
            { taskId: 'X-1', pr, events: [answered('DEC-0007', 'a')] },
            d,
          );
        const heads = (pattern: string) => sh(remote, 'branch', '--list', pattern);

        it.each([true, false])(
          'merged before the push: deletes the recreated branch and opens an answer PR (pr=%s)',
          (pr) => {
            const { add, listed } = addThenList();
            const d = hooked(listed, add.branch, {
              state: stateOf('MERGED'),
              before: () => mergeAdd(add.branch),
            });
            const withUrl: FileDeps = {
              ...d,
              exec(cmd, args, cwd) {
                if (cmd === 'gh' && args[1] === 'create') {
                  ghCalls.push(args);
                  return { status: 0, stdout: 'https://github.com/o/r/pull/9\n', stderr: '' };
                }
                return d.exec(cmd, args, cwd);
              },
            };
            const ans = answer(withUrl, pr);
            expect(ans.prUrl).toBe('https://github.com/o/r/pull/9');
            expect(ans.branch).toMatch(/^ai-sdlc\/file-dec-0007-answer-\d{4}$/);
            expect(heads(add.branch)).toBe('');
            expect(sh(remote, 'show', `${ans.branch}:${EVENT_LOG_REL}`)).toContain(
              '"operator-answered"',
            );
            expect(sh(remote, 'rev-list', '--count', `main..${ans.branch}`)).toBe('1');
            expect(ghCalls.filter((a) => a[1] === 'create')).toHaveLength(1);
          },
        );

        it('a failed branch delete warns and still files the answer PR', () => {
          const { add, listed } = addThenList();
          const err = vi.spyOn(console, 'error').mockImplementation(() => {});
          const ans = answer(
            hooked(listed, add.branch, {
              state: stateOf('MERGED'),
              before: () => mergeAdd(add.branch),
              failDelete: true,
            }),
          );
          expect(ans.branch).toMatch(/-answer-\d{4}$/);
          expect(err.mock.calls.flat().join('\n')).toMatch(/could not delete .*delete denied/);
          err.mockRestore();
        });

        it.each([EVENT_LOG_REL, 'per-event'])(
          'merged after the push, answer on main (%s): reports the add PR, files nothing more',
          (store) => {
            if (store === 'per-event') commitMain(`${EVENTS_DIR_REL}/.gitkeep`, '');
            const { add, listed } = addThenList();
            const ans = answer(
              hooked(listed, add.branch, {
                state: stateOf('MERGED'),
                after: () => mergeAdd(add.branch),
              }),
            );
            expect(ans).toEqual({ branch: add.branch, prUrl: url });
            expect(heads('ai-sdlc/file-dec-0007-answer-*')).toBe('');
            expect(ghCalls.filter((a) => a[1] === 'create')).toHaveLength(0);
          },
        );

        it('still open: reads the state once and appends as before', () => {
          const { add, listed } = addThenList();
          const ans = answer(hooked(listed, add.branch, { state: stateOf('OPEN') }));
          expect(ans).toEqual({ branch: add.branch, prUrl: url });
          expect(ghCalls.map((a) => a[1])).toEqual(['list', 'view']);
          expect(heads('ai-sdlc/file-dec-0007-answer-*')).toBe('');
        });

        it.each([
          [stateOf('CLOSED'), /the add PR is CLOSED/],
          [{ status: 1, stdout: '', stderr: 'gh: boom' }, /state could not be read: gh: boom/],
          [{ status: 0, stdout: 'not json', stderr: '' }, /state could not be read: not json/],
        ])('fails and keeps the branch when the PR is not confirmed open: %o', (state, message) => {
          const { add, listed } = addThenList();
          expect(() => answer(hooked(listed, add.branch, { state }))).toThrow(message);
          expect(heads(add.branch)).not.toBe('');
          expect(heads('ai-sdlc/file-dec-0007-answer-*')).toBe('');
        });
      });

      it('validates the option against the decision on the branch', () => {
        const add = fileDecision(
          repo,
          'DEC-0007',
          { taskId: 'X-1', pr: true, events: [openedEv] },
          deps,
        );
        const d = withList(() => ({
          status: 0,
          stdout: JSON.stringify([{ number: 1, url, headRefName: add.branch }]),
          stderr: '',
        }));
        expect(() =>
          fileDecision(
            repo,
            'DEC-0007',
            { taskId: 'X-1', pr: true, events: [answered('DEC-0007', 'zz')] },
            d,
          ),
        ).toThrow(/not an option/);
      });

      it('refuses as today when no open add PR carries the decision', () => {
        const d = withList(() => ({
          status: 0,
          stdout: JSON.stringify([
            { number: 3, url, headRefName: 'ai-sdlc/file-dec-0008-add-1200' },
            { number: 4, url, headRefName: 'ai-sdlc/file-dec-0007-add-9999' },
            { number: 5, headRefName: 'ai-sdlc/file-dec-0007-add-1200' },
          ]),
          stderr: '',
        }));
        expect(() =>
          fileDecision(
            repo,
            'DEC-0007',
            { taskId: 'X-1', pr: false, events: [answered('DEC-0007', 'a')] },
            d,
          ),
        ).toThrow(`no decision-opened event for DEC-0007 in ${EVENT_LOG_REL}`);
        const garbled = withList(() => ({ status: 0, stdout: 'not json', stderr: '' }));
        expect(() =>
          fileDecision(
            repo,
            'DEC-0007',
            { taskId: 'X-1', pr: false, events: [answered('DEC-0007', 'a')] },
            garbled,
          ),
        ).toThrow(/^no decision-opened event for DEC-0007/);
      });

      it('names the gh failure next to the not-found message', () => {
        const d = withList(() => ({ status: 1, stdout: '', stderr: 'gh: not logged in' }));
        expect(() =>
          fileDecision(
            repo,
            'DEC-0007',
            { taskId: 'X-1', pr: false, events: [answered('DEC-0007', 'a')] },
            d,
          ),
        ).toThrow(/no decision-opened event for DEC-0007 .*gh pr list failed: gh: not logged in/);
      });

      it('a decision on main never queries open PRs', () => {
        commitMain(EVENT_LOG_REL, opened({ options: [{ id: 'a' }] }));
        const r = file([answered('DEC-0001', 'a')]);
        expect(r.branch).toMatch(/^ai-sdlc\/file-dec-0001-answer-\d{4}$/);
        expect(ghCalls.filter((a) => a[1] === 'list')).toHaveLength(0);
      });
    });

    it('refuses an event for a different decision', () => {
      expect(() => file([answered('DEC-0002', 'a')])).toThrow(/in-memory event is for DEC-0002/);
    });

    it('refuses a pair already on origin/main', () => {
      commitMain(
        EVENT_LOG_REL,
        opened({ options: [{ id: 'a' }] }) +
          ev('DEC-0001', 'operator-answered', { chosenOptionId: 'a', by: 'planner' }) +
          '\n',
      );
      expect(() => file([answered('DEC-0001', 'a')])).toThrow(/duplicate/);
    });

    it('refuses an invalid option on an in-memory answer', () => {
      commitMain(EVENT_LOG_REL, opened({ options: [{ id: 'a' }] }));
      expect(() => file([answered('DEC-0001', 'zz')])).toThrow(/not an option/);
    });
  });

  describe('AISDLC-1474 repository prettier on written files', () => {
    const realPrettier = join(
      dirname(createRequire(import.meta.url).resolve('prettier/package.json')),
      'bin',
      'prettier.cjs',
    );
    const installPrettier = (target = realPrettier) => {
      commitMain('.gitignore', 'node_modules/\n');
      mkdirSync(join(repo, 'node_modules/.bin'), { recursive: true });
      symlinkSync(target, join(repo, 'node_modules/.bin/prettier'));
    };
    const ugly = '---\nid: AISDLC-900\n---\n\n*   one\n*   two\n';
    const check = (branch: string, rel: string) => {
      const out = join(root, 'check', rel);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, sh(remote, 'show', `${branch}:${rel}`) + '\n');
      return spawnSync(realPrettier, ['--check', out], { encoding: 'utf8' }).status;
    };

    it('formats the task file before the commit and removes the source copy', () => {
      installPrettier();
      mkdirSync(join(repo, 'backlog/tasks'), { recursive: true });
      const p = 'backlog/tasks/aisdlc-900 - thing.md';
      writeFileSync(join(repo, p), ugly);
      const r = fileTask(repo, p, { pr: true, brief: false }, deps);
      expect(sh(remote, 'show', `${r.branch}:${p}`)).toContain('- one\n- two');
      expect(check(r.branch, p)).toBe(0);
      expect(existsSync(join(repo, p))).toBe(false);
    });

    it('formats the evidence JSON but never the event files', () => {
      installPrettier();
      commitMain(
        EVENT_LOG_REL,
        ev('DEC-0001', 'decision-opened', { options: [{ id: 'a' }] }) + '\n',
      );
      const rel = '.ai-sdlc/decisions/evidence/DEC-0001.json';
      const answered = {
        eventVersion: 'v1',
        type: 'operator-answered',
        ts: 't',
        decisionId: 'DEC-0001',
        chosenOptionId: 'a',
        by: 'planner',
      };
      const r = fileDecision(
        repo,
        'DEC-0001',
        { taskId: 'X-1', pr: false, events: [answered], files: [{ rel, content: '{"ledger":1}' }] },
        deps,
      );
      expect(sh(remote, 'show', `${r.branch}:${rel}`)).toBe('{ "ledger": 1 }');
      expect(check(r.branch, rel)).toBe(0);
      const log = sh(remote, 'show', `${r.branch}:${EVENT_LOG_REL}`).split('\n');
      expect(log[1]).toBe(JSON.stringify(answered));
    });

    it("honours the repository's .prettierignore", () => {
      installPrettier();
      commitMain('.prettierignore', 'backlog/\n');
      mkdirSync(join(repo, 'backlog/tasks'), { recursive: true });
      const p = 'backlog/tasks/aisdlc-900 - thing.md';
      writeFileSync(join(repo, p), ugly);
      const r = fileTask(repo, p, { pr: true, brief: false }, deps);
      expect(sh(remote, 'show', `${r.branch}:${p}`) + '\n').toBe(ugly);
    });

    it.skipIf(!CAN_EXEC_TMP)(
      'a prettier error keeps the file as written, warns and still files',
      () => {
        const bad = join(root, 'bad-prettier.sh');
        writeFileSync(bad, '#!/bin/sh\necho boom >&2\nexit 2\n');
        chmodSync(bad, 0o755);
        installPrettier(bad);
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        mkdirSync(join(repo, 'backlog/tasks'), { recursive: true });
        const p = 'backlog/tasks/aisdlc-900 - thing.md';
        writeFileSync(join(repo, p), ugly);
        const r = fileTask(repo, p, { pr: true, brief: false }, deps);
        expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
        expect(sh(remote, 'show', `${r.branch}:${p}`) + '\n').toBe(ugly);
        expect(err.mock.calls.flat().join('\n')).toMatch(
          /warning: prettier could not format backlog\/tasks\/aisdlc-900 - thing\.md.*boom/,
        );
        err.mockRestore();
      },
    );

    it('formats the completed file written by task --close', () => {
      installPrettier();
      commitMain('backlog/tasks/aisdlc-900 - thing.md', ugly);
      ghCalls = [];
      const r = closeTask(repo, 'AISDLC-900', { reason: 'withdrawn', pr: false }, deps);
      const dest = 'backlog/completed/aisdlc-900 - thing.md';
      expect(check(r.branch, dest)).toBe(0);
    });
  });

  describe('per-event store (AISDLC-852)', () => {
    const open = () =>
      makeDecisionOpenedEvent({
        by: 'test-author',
        decisionId: 'DEC-0001',
        source: 'ad-hoc',
        scope: 'test',
        summary: 's',
        options: [
          { id: 'opt-a', description: 'a' },
          { id: 'opt-b', description: 'b' },
        ],
      } as Parameters<typeof makeDecisionOpenedEvent>[0]);

    it('files from events/ only, writing one new per-event file (no legacy log)', () => {
      sh(repo, 'rm', '-q', EVENT_LOG_REL);
      sh(repo, 'commit', '-m', 'drop legacy');
      sh(repo, 'push', 'origin', 'HEAD:refs/heads/main');
      appendDecisionEvent(open(), { workDir: repo });
      const r = fileDecision(repo, 'DEC-0001', { taskId: 'X-1', answer: 'opt-a', pr: false }, deps);
      const files = sh(remote, 'ls-tree', '--name-only', `${r.branch}:.ai-sdlc/_decisions/events`)
        .split('\n')
        .filter((f) => f.includes('operator-answered'));
      expect(files).toHaveLength(1);
      expect(() => sh(remote, 'show', `${r.branch}:${EVENT_LOG_REL}`)).toThrow();
    });

    it('refuses a duplicate answer split across the two stores', () => {
      writeFileSync(join(repo, EVENT_LOG_REL), JSON.stringify(open()) + '\n');
      appendDecisionEvent(
        makeOperatorAnsweredEvent({
          decisionId: 'DEC-0001',
          chosenOptionId: 'opt-a',
          by: 'planner',
        } as Parameters<typeof makeOperatorAnsweredEvent>[0]),
        { workDir: repo },
      );
      expect(() =>
        fileDecision(repo, 'DEC-0001', { taskId: 'X-1', answer: 'opt-a', pr: false }, deps),
      ).toThrow(/duplicate \(decisionId, type\) pair DEC-0001 operator-answered/);
    });

    it('keeps appending to the legacy log when no events/ directory exists', () => {
      commitMain(EVENT_LOG_REL, JSON.stringify(open()) + '\n');
      const r = fileDecision(repo, 'DEC-0001', { taskId: 'X-1', answer: 'opt-a', pr: false }, deps);
      expect(sh(remote, 'show', `${r.branch}:${EVENT_LOG_REL}`)).toContain('"operator-answered"');
    });
  });

  function withOptions(): FileDeps {
    // local log carries the opened event with options; main (remote) has none of the answer
    writeFileSync(
      join(repo, EVENT_LOG_REL),
      [
        ev('DEC-0001', 'decision-opened'),
        ev('DEC-0002', 'decision-opened', { options: [{ id: 'a' }] }),
      ].join('\n') + '\n',
    );
    return deps;
  }

  it('refuses unknown option, duplicate answer, missing decision, and a corrupt log', () => {
    const d = withOptions();
    expect(() =>
      fileDecision(repo, 'DEC-0001', { taskId: 'T-1', answer: 'zz', pr: false }, d),
    ).toThrow(/not an option/);
    expect(() => fileDecision(repo, 'DEC-0009', { taskId: 'T-1', pr: false }, d)).toThrow(
      /no decision-opened/,
    );
    writeFileSync(
      join(repo, EVENT_LOG_REL),
      [
        ev('DEC-0001', 'decision-opened', { options: [{ id: 'a' }] }),
        ev('DEC-0001', 'operator-answered'),
      ].join('\n') + '\n',
    );
    expect(() =>
      fileDecision(repo, 'DEC-0001', { taskId: 'T-1', answer: 'a', pr: false }, d),
    ).toThrow(/duplicate/);
    writeFileSync(
      join(repo, EVENT_LOG_REL),
      [ev('DEC-0001', 'decision-opened'), ev('DEC-0001', 'decision-opened')].join('\n') + '\n',
    );
    expect(() => fileDecision(repo, 'DEC-0001', { taskId: 'T-1', pr: false }, d)).toThrow(
      /duplicate/,
    );
    writeFileSync(join(repo, EVENT_LOG_REL), '{not json\n');
    expect(() => fileDecision(repo, 'DEC-0001', { taskId: 'T-1', pr: false }, d)).toThrow(
      /not valid JSON/,
    );
    writeFileSync(join(repo, EVENT_LOG_REL), '[1]\n');
    expect(() => fileDecision(repo, 'DEC-0001', { taskId: 'T-1', pr: false }, d)).toThrow(
      /not a JSON object/,
    );
  });

  it('warns on a pair duplicated on origin/main and files; refuses to grow it (AISDLC-922)', () => {
    const open = (ts: string) => ev('DEC-0001', 'decision-opened', { ts, options: [{ id: 'a' }] });
    const dup = [open('t1'), open('t2')].join('\n') + '\n';
    commitMain(EVENT_LOG_REL, dup);
    const d = withOptions();
    writeFileSync(join(repo, EVENT_LOG_REL), dup);
    const warn = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const r = fileDecision(repo, 'DEC-0001', { taskId: 'T-1', answer: 'a', pr: false }, d);
      expect(r).toBeDefined();
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/warning:.*DEC-0001 decision-opened/),
      );
      writeFileSync(join(repo, EVENT_LOG_REL), dup + open('t3') + '\n');
      expect(() => fileDecision(repo, 'DEC-0001', { taskId: 'T-1', pr: false }, d)).toThrow(
        /duplicate \(decisionId, type\) pair DEC-0001 decision-opened/,
      );
    } finally {
      warn.mockRestore();
    }
  });

  describe('repeatable routing-changed and decision-scoped duplicates (AISDLC-1469)', () => {
    const move = (id: string, fromTier: string, toTier: string, ts = 't') =>
      ev(id, 'routing-changed', { ts, fromTier, toTier });
    const opened4 = ev('DEC-0004', 'decision-opened', { options: [{ id: 'a' }] });
    const onMain = [opened4, move('DEC-0004', 'operational', 'design', 't1')];
    const setup = (localExtra: string[]) => {
      commitMain(EVENT_LOG_REL, onMain.join('\n') + '\n');
      writeFileSync(join(repo, EVENT_LOG_REL), [...onMain, ...localExtra].join('\n') + '\n');
    };
    const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

    it('files the DEC-0004 shape: design->operator local beside operational->design on main', () => {
      setup([
        move('DEC-0004', 'design', 'operator', 't2'),
        ev('DEC-0013', 'decision-opened', { ts: 't3' }),
      ]);
      const other = fileDecision(repo, 'DEC-0013', { taskId: 'T-1', pr: false }, deps);
      expect(sh(remote, 'show', `${other.branch}:${EVENT_LOG_REL}`)).toContain('DEC-0013');
      // appendEvents over the legacy log holds both moves for DEC-0004 and accepts them.
      const own = fileDecision(repo, 'DEC-0004', { taskId: 'T-1', pr: false }, deps);
      const log = sh(remote, 'show', `${own.branch}:${EVENT_LOG_REL}`);
      expect(log).toContain('"toTier":"design"');
      expect(log).toContain('"toTier":"operator"');
    });

    it('refuses a double write of the same move on the decision being filed', () => {
      setup([move('DEC-0004', 'operational', 'design', 't2')]);
      expect(() => fileDecision(repo, 'DEC-0004', { taskId: 'T-1', pr: false }, deps)).toThrow(
        /duplicate \(decisionId, type\) pair DEC-0004 routing-changed operational>design/,
      );
    });

    it('warns, naming the event file, on a duplicate of another decision and files', () => {
      setup([
        move('DEC-0004', 'operational', 'design', 't2'),
        ev('DEC-0004', 'operator-answered', { ts: 't4' }),
        ev('DEC-0004', 'operator-answered', { ts: 't5' }),
        ev('DEC-0013', 'decision-opened', { ts: 't3' }),
      ]);
      const warn = quiet();
      try {
        const r = fileDecision(repo, 'DEC-0013', { taskId: 'T-1', pr: false }, deps);
        expect(r.branch).toMatch(/^ai-sdlc\/file-dec-0013-add-\d{4}$/);
        expect(warn).toHaveBeenCalledWith(
          expect.stringMatching(
            /warning:.*DEC-0004 routing-changed operational>design in \.ai-sdlc\/_decisions\/events\/t2__DEC-0004__routing-changed__\w+\.json; not part of DEC-0013/,
          ),
        );
        expect(warn).toHaveBeenCalledWith(
          expect.stringMatching(/warning:.*DEC-0004 operator-answered in .*t5__DEC-0004/),
        );
      } finally {
        warn.mockRestore();
      }
      // The same log still refuses filing DEC-0004 itself.
      expect(() => fileDecision(repo, 'DEC-0004', { taskId: 'T-1', pr: false }, deps)).toThrow(
        /duplicate/,
      );
    });

    it('names the bare pair when an event has no usable timestamp', () => {
      const warn = quiet();
      try {
        assertNoDuplicatePairs(
          [
            { decisionId: 'DEC-0004', type: 'operator-answered' },
            { decisionId: 'DEC-0004', type: 'operator-answered' },
          ],
          'x',
          new Map(),
          'DEC-0013',
        );
        expect(warn).toHaveBeenCalledWith(
          expect.stringMatching(/in DEC-0004 operator-answered; not part of DEC-0013/),
        );
      } finally {
        warn.mockRestore();
      }
    });
  });

  it('rebase rebuilds a conflicting branch in place: same branch, same PR, re-armed (DEC-0088)', () => {
    const d = deps;
    writeFileSync(
      join(repo, EVENT_LOG_REL),
      [
        ev('DEC-0001', 'decision-opened'),
        ev('DEC-0002', 'decision-opened', { options: [{ id: 'a' }] }),
      ].join('\n') + '\n',
    );
    const first = fileDecision(repo, 'DEC-0002', { taskId: 'AISDLC-801', pr: true }, d);
    sh(repo, 'checkout', '-f', '--detach', 'origin/main');
    writeFileSync(
      join(repo, EVENT_LOG_REL),
      readFileSync(join(repo, EVENT_LOG_REL), 'utf8') + ev('DEC-0003', 'decision-opened') + '\n',
    );
    sh(repo, 'add', '-A');
    sh(repo, 'commit', '-m', 'main moves');
    sh(repo, 'push', 'origin', 'HEAD:refs/heads/main');
    ghCalls = [];
    const r = fileRebase(repo, 'DEC-0002', { pr: true }, d);
    expect(first.branch).toMatch(/^ai-sdlc\/file-dec-0002-add-\d{4}$/);
    expect(r.branch).toBe(first.branch);
    expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
    expect(r.armed).toBe(true);
    const log = parseLogStrict(sh(remote, 'show', `${r.branch}:${EVENT_LOG_REL}`), 'x').events.map(
      (e) => e.decisionId,
    );
    expect(log).toEqual(['DEC-0001', 'DEC-0003', 'DEC-0002']);
    // no PR is created or closed, no comment; only the lookup of the existing PR
    expect(ghCalls.map((c) => c[1])).toEqual(['list']);
    expect(armCalls).toHaveLength(1);
    expect(armCalls[0].slice(1)).toEqual(['1', '--source-kind', 'docs', '--arm']);
    // the remote has no replacement branch
    expect(sh(remote, 'branch', '--list', 'ai-sdlc/file-dec-0002*')).not.toContain('-r2');
    // a second rebase works too (temporary local branch was cleaned up)
    expect(fileRebase(repo, 'DEC-0002', { pr: false }, d).branch).toBe(first.branch);
  });

  it('rebase carries non-log files and refuses a branch with no changes', () => {
    fileTask(repo, writeTask(), { pr: false }, deps);
    const r = fileRebase(repo, 'AISDLC-900', { pr: false }, deps);
    expect(r.branch).toBe('ai-sdlc/file-aisdlc-900');
    expect(sh(remote, 'show', `${r.branch}:backlog/tasks/aisdlc-900 - thing.md`)).toContain('body');
    sh(repo, 'push', 'origin', 'origin/main:refs/heads/ai-sdlc/file-empty');
    expect(() => fileRebase(repo, 'empty', { pr: false }, deps)).toThrow(/no changes/);
  });

  describe('AISDLC-1601 in-place rebuild and update branches', () => {
    const TASK = 'backlog/tasks/aisdlc-900 - thing.md';
    const deleted: string[][] = [];
    const strict = (): FileDeps => {
      deleted.length = 0;
      const inner = deps.exec;
      return {
        ...deps,
        pushWithoutPr: false,
        exec(cmd, args, cwd) {
          if (cmd === 'git' && (args[0] === 'branch' || args.includes('--delete'))) {
            deleted.push(args);
          }
          if (cmd === 'git' && args[0] === 'push' && args.includes('--delete')) deleted.push(args);
          return inner(cmd, args, cwd);
        },
      };
    };
    const corrected = () => {
      const p = join(root, 'aisdlc-900 - thing.md');
      writeFileSync(p, '---\nid: AISDLC-900\n---\nfixed\n');
      return p;
    };

    it('rebase --pr rebuilds in place without --pr refusal, with and without --source', () => {
      fileTask(repo, writeTask(), { pr: true }, deps);
      const d = strict();
      const r1 = fileRebase(repo, 'AISDLC-900', { pr: true }, d);
      expect(r1.branch).toBe('ai-sdlc/file-aisdlc-900');
      expect(r1.prUrl).toBe('https://github.com/o/r/pull/1');
      const r2 = fileRebase(repo, 'AISDLC-900', { pr: true, source: corrected() }, d);
      expect(r2.branch).toBe('ai-sdlc/file-aisdlc-900');
      expect(sh(remote, 'show', `${r2.branch}:${TASK}`)).toContain('fixed');
      expect(deleted).toEqual([]);
    });

    it('a new filing without --pr is still refused', () => {
      expect(() => fileTask(repo, writeTask(), { pr: false }, strict())).toThrow(/without --pr/);
    });

    it('freeUpdateBranch treats a leftover local branch as taken and never deletes it', () => {
      commitMain(TASK, '---\nid: AISDLC-900\n---\nold\n');
      sh(repo, 'branch', 'ai-sdlc/update-aisdlc-900');
      const d = strict();
      const r = fileTask(repo, writeTask(), { pr: true, brief: false, update: true }, d);
      expect(r.branch).toBe('ai-sdlc/update-aisdlc-900-2');
      expect(sh(repo, 'branch', '--list', 'ai-sdlc/update-aisdlc-900')).toContain(
        'ai-sdlc/update-aisdlc-900',
      );
    });

    it('rebase <id> --pr rebuilds a conflicting open update PR in place', () => {
      commitMain(TASK, '---\nid: AISDLC-900\n---\nold\n');
      const upd = fileTask(repo, writeTask(), { pr: true, brief: false, update: true }, deps);
      expect(upd.branch).toBe('ai-sdlc/update-aisdlc-900');
      commitMain(TASK, '---\nid: AISDLC-900\n---\nmain moved\n');
      const d = strict();
      const r = fileRebase(repo, 'AISDLC-900', { pr: true }, d);
      expect(r.branch).toBe('ai-sdlc/update-aisdlc-900');
      expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
      expect(sh(remote, 'merge-base', '--is-ancestor', 'main', r.branch) ?? '').toBe('');
      expect(sh(remote, 'show', `${r.branch}:${TASK}`)).toContain('body');
      expect(deleted).toEqual([]);
    });
  });

  describe('AISDLC-1045 corrected source', () => {
    const corrected = (id = 'AISDLC-900') => {
      const p = join(root, `${id.toLowerCase()} - thing.md`);
      writeFileSync(p, `---\nid: ${id}\n---\nfixed\n`);
      return p;
    };

    it('rebase --source replaces the branch copy and keeps the same branch and PR', () => {
      fileTask(repo, writeTask(), { pr: false }, deps);
      const r = fileRebase(repo, 'AISDLC-900', { pr: true, source: corrected() }, deps);
      expect(r.branch).toBe('ai-sdlc/file-aisdlc-900');
      expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
      const body = sh(remote, 'show', `${r.branch}:backlog/tasks/aisdlc-900 - thing.md`);
      expect(body).toContain('fixed');
      expect(body).not.toContain('body');
    });

    it('refuses a source whose id does not match, or that fails drift', () => {
      fileTask(repo, writeTask(), { pr: false }, deps);
      expect(() =>
        fileRebase(repo, 'AISDLC-900', { pr: false, source: corrected('AISDLC-901') }, deps),
      ).toThrow(/does not match/);
      drift = 'backlog-drift: bad ref';
      expect(() =>
        fileRebase(repo, 'AISDLC-900', { pr: false, source: corrected() }, deps),
      ).toThrow(/backlog-drift/);
    });

    it('--update on a task only on its filing branch delegates to the rebase', () => {
      fileTask(repo, writeTask(), { pr: false }, deps);
      const r = fileTask(repo, corrected(), { pr: false, update: true }, deps);
      expect(r.branch).toBe('ai-sdlc/file-aisdlc-900');
      expect(sh(remote, 'show', `${r.branch}:backlog/tasks/aisdlc-900 - thing.md`)).toContain(
        'fixed',
      );
    });

    it('--update on a task on main keeps the update branch', () => {
      fileTask(repo, writeTask(), { pr: false }, deps);
      commitMain('backlog/tasks/aisdlc-900 - thing.md', '---\nid: AISDLC-900\n---\nold\n');
      const r = fileTask(repo, corrected(), { pr: false, update: true }, deps);
      expect(r.branch).toBe('ai-sdlc/update-aisdlc-900');
    });
  });

  describe('AISDLC-1241 task --close', () => {
    const TASK = 'backlog/tasks/aisdlc-900 - thing.md';
    const seed = () =>
      commitMain(TASK, '---\nid: AISDLC-900\nstatus: To Do\ndispatchable: false\n---\nbody\n');
    const prList = (heads: string[]) => {
      const inner = deps.exec;
      deps = {
        ...deps,
        exec(cmd, args, cwd) {
          if (cmd === 'gh' && args[1] === 'list') {
            return {
              status: 0,
              stdout: JSON.stringify(heads.map((h, i) => ({ number: i + 7, headRefName: h }))),
              stderr: '',
            };
          }
          return inner(cmd, args, cwd);
        },
      };
    };
    const board = (sub: string) => {
      mkdirSync(join(repo, '.ai-sdlc/dispatch', sub), { recursive: true });
      writeFileSync(
        join(repo, '.ai-sdlc/dispatch', sub, 'AISDLC-900.dispatch.json'),
        '{"taskId":"AISDLC-900"}',
      );
    };

    it('moves the file to completed with status Done and a Closed section', () => {
      seed();
      const r = closeTask(
        repo,
        'aisdlc-900',
        { reason: 'superseded', supersededBy: 'AISDLC-901', pr: false },
        deps,
      );
      expect(r.branch).toBe('ai-sdlc/close-aisdlc-900');
      const names = sh(remote, 'diff', '--name-status', 'main', r.branch).split('\n');
      expect(names.map((l) => l.split('\t')[0]).sort()).toEqual(['A', 'D']);
      const moved = sh(remote, 'show', `${r.branch}:backlog/completed/aisdlc-900 - thing.md`);
      expect(moved).toContain('status: Done');
      expect(moved).toContain('## Closed');
      expect(moved).toContain('- Reason: superseded');
      expect(moved).toContain('- Superseded by: AISDLC-901');
    });

    it('with --pr opens and arms the filing PR', () => {
      seed();
      const r = closeTask(repo, 'AISDLC-900', { reason: 'withdrawn', pr: true }, deps);
      expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
      expect(r.armed).toBe(true);
      expect(armCalls).toHaveLength(1);
    });

    it('adds a status line when the task has none', () => {
      commitMain(TASK, '---\nid: AISDLC-900\n---\nbody\n');
      const r = closeTask(repo, 'AISDLC-900', { reason: 'x', pr: false }, deps);
      expect(sh(remote, 'show', `${r.branch}:backlog/completed/aisdlc-900 - thing.md`)).toContain(
        'status: Done',
      );
    });

    it('refuses an empty reason', () => {
      seed();
      expect(() => closeTask(repo, 'AISDLC-900', { reason: '  ', pr: false }, deps)).toThrow(
        /--reason must not be empty/,
      );
    });

    it('refuses an open PR', () => {
      seed();
      prList(['ai-sdlc/aisdlc-900-thing']);
      expect(() => closeTask(repo, 'AISDLC-900', { reason: 'x', pr: false }, deps)).toThrow(
        /open PR \(#7\)/,
      );
    });

    it('AISDLC-1477: pushes ai-sdlc/close-<id> when the merged filing branch is on origin', () => {
      seed();
      // A squash-merged filing PR leaves ai-sdlc/file-<id> on origin off main's history.
      sh(repo, 'checkout', '-q', '--orphan', 'stale');
      sh(repo, 'commit', '-q', '--allow-empty', '-m', 'filing');
      sh(repo, 'push', '-q', 'origin', 'HEAD:refs/heads/ai-sdlc/file-aisdlc-900');
      sh(repo, 'checkout', '-q', 'main');
      const r = closeTask(repo, 'AISDLC-900', { reason: 'shipped', pr: true }, deps);
      expect(r.branch).toBe('ai-sdlc/close-aisdlc-900');
      expect(r.prUrl).toBe('https://github.com/o/r/pull/1');
      const create = ghCalls.find((c) => c[1] === 'create')!;
      expect(create[create.indexOf('--head') + 1]).toBe('ai-sdlc/close-aisdlc-900');
      expect(sh(remote, 'log', '-1', '--format=%s', r.branch)).toBe(
        'chore(docs): close backlog task AISDLC-900 (AISDLC-900)',
      );
    });

    it.each([
      'ai-sdlc/close-aisdlc-900',
      'ai-sdlc/file-aisdlc-900',
      'ai-sdlc/update-aisdlc-900',
      'ai-sdlc/update-aisdlc-900-2',
    ])('AISDLC-1477: refuses an open PR from %s', (head) => {
      seed();
      prList([head]);
      expect(() => closeTask(repo, 'AISDLC-900', { reason: 'x', pr: false }, deps)).toThrow(
        /open PR \(#7\)/,
      );
    });

    it('refuses a live inflight claim', () => {
      seed();
      board('inflight');
      expect(() => closeTask(repo, 'AISDLC-900', { reason: 'x', pr: false }, deps)).toThrow(
        /live inflight claim/,
      );
    });

    it('refuses a queued manifest', () => {
      seed();
      board('queue');
      expect(() => closeTask(repo, 'AISDLC-900', { reason: 'x', pr: false }, deps)).toThrow(
        /queued manifest/,
      );
    });

    it('refuses an unknown, completed or malformed id and a bad superseding id', () => {
      expect(() => closeTask(repo, 'AISDLC-900', { reason: 'x', pr: false }, deps)).toThrow(
        /not found on origin\/main/,
      );
      commitMain('backlog/completed/aisdlc-901 - done.md', '---\nid: AISDLC-901\n---\n');
      expect(() => closeTask(repo, 'AISDLC-901', { reason: 'x', pr: false }, deps)).toThrow(
        /already completed/,
      );
      expect(() => closeTask(repo, 'nope', { reason: 'x', pr: false }, deps)).toThrow(
        /not a task id/,
      );
      expect(() =>
        closeTask(repo, 'AISDLC-900', { reason: 'x', supersededBy: 'zz', pr: false }, deps),
      ).toThrow(/--superseded-by/);
    });

    it('a failing drift check refuses and leaves no branch', () => {
      seed();
      drift = 'backlog-drift: bad ref';
      expect(() => closeTask(repo, 'AISDLC-900', { reason: 'x', pr: false }, deps)).toThrow(
        /backlog-drift/,
      );
    });

    it('the CLI routes --close and refuses a missing path', async () => {
      seed();
      const cwd = process.cwd();
      process.chdir(repo);
      try {
        expect(await runFileCli(['task', '--close', 'AISDLC-900', '--reason', 'r'], deps)).toBe(0);
        expect(await runFileCli(['task'], deps)).toBe(2);
        expect(await runFileCli(['task', '--close', 'AISDLC-900'], deps)).toBe(1);
      } finally {
        process.chdir(cwd);
      }
    });
  });

  it('answers a decision already opened on main, appending only the new event', () => {
    const opened = ev('DEC-0005', 'decision-opened', { options: [{ id: 'a' }] });
    commitMain(EVENT_LOG_REL, ev('DEC-0001', 'decision-opened') + '\n' + opened + '\n');
    const r = fileDecision(
      repo,
      'DEC-0005',
      { taskId: 'AISDLC-801', answer: 'a', pr: false },
      deps,
    );
    const log = sh(remote, 'show', `${r.branch}:${EVENT_LOG_REL}`).split('\n');
    expect(
      log.filter((l) => l.includes('"decision-opened"') && l.includes('DEC-0005')),
    ).toHaveLength(1);
    expect(log.filter((l) => l.includes('"operator-answered"'))).toHaveLength(1);
  });

  it('refuses task paths outside backlog/tasks and rebase of out-of-scope paths', () => {
    expect(() => fileTask(repo, '../elsewhere.md', { pr: false }, deps)).toThrow(/not found/);
    expect(() => fileTask(repo, 'docs/x.txt', { pr: false }, deps)).toThrow(/\.md/);
    sh(repo, 'checkout', '-b', 'tmp-wf');
    mkdirSync(join(repo, '.github/workflows'), { recursive: true });
    writeFileSync(join(repo, '.github/workflows/x.yml'), 'a');
    sh(repo, 'add', '-A');
    sh(repo, 'commit', '-m', 'wf');
    sh(repo, 'push', 'origin', 'HEAD:refs/heads/ai-sdlc/file-wf');
    expect(() => fileRebase(repo, 'wf', { pr: false }, deps)).toThrow(/outside the filing scope/);
  });

  it('rebase ignores files the branch deleted', () => {
    commitMain('backlog/tasks/aisdlc-7 - gone.md', 'x');
    sh(repo, 'checkout', '-b', 'tmp-del');
    sh(repo, 'rm', '-q', 'backlog/tasks/aisdlc-7 - gone.md');
    mkdirSync(join(repo, 'backlog/tasks'), { recursive: true });
    writeFileSync(join(repo, 'backlog/tasks/aisdlc-8 - new.md'), 'n');
    sh(repo, 'add', '-A');
    sh(repo, 'commit', '-m', 'del');
    sh(repo, 'push', 'origin', 'HEAD:refs/heads/ai-sdlc/file-del');
    const r = fileRebase(repo, 'del', { pr: false }, deps);
    expect(sh(remote, 'show', `${r.branch}:backlog/tasks/aisdlc-8 - new.md`)).toBe('n');
  });

  it('cleans up the worktree and branch when publishing fails', () => {
    const failing: FileDeps = {
      ...deps,
      exec(cmd, args, cwd) {
        if (cmd === 'git' && args[0] === 'push') return { status: 1, stdout: '', stderr: 'boom' };
        return deps.exec(cmd, args, cwd);
      },
    };
    expect(() => fileTask(repo, writeTask(), { pr: false }, failing)).toThrow(/boom/);
    expect(sh(repo, 'branch', '--list', 'ai-sdlc/file-aisdlc-900')).toBe('');
    expect(() => fileTask(repo, writeTask(), { pr: false }, deps)).not.toThrow();
  });

  describe('AISDLC-1437 filings are not spaced', () => {
    let cwd0: string;
    beforeEach(() => {
      cwd0 = process.cwd();
      process.chdir(repo);
    });
    afterEach(() => process.chdir(cwd0));

    it('two back-to-back task --pr filings both open a PR with no wait and no rate_limit call', async () => {
      const execCalls: string[][] = [];
      const recording: FileDeps = {
        ...deps,
        exec(cmd, args, cwd) {
          execCalls.push([cmd, ...args]);
          return deps.exec(cmd, args, cwd);
        },
      };
      const a = writeTask('aisdlc-900 - thing.md');
      mkdirSync(join(repo, 'backlog/tasks'), { recursive: true });
      const b = join('backlog/tasks', 'aisdlc-901 - other.md');
      writeFileSync(join(repo, b), '---\nid: AISDLC-901\n---\nbody\n');
      const out: string[] = [];
      const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        out.push(String(chunk));
        return true;
      });
      const started = Date.now();
      try {
        expect(await runFileCli(['task', a, '--pr', '--no-brief'], recording)).toBe(0);
        expect(await runFileCli(['task', b, '--pr', '--no-brief'], recording)).toBe(0);
      } finally {
        spy.mockRestore();
      }
      expect(Date.now() - started).toBeLessThan(60_000);
      const prs = out.map((l) => JSON.parse(l) as { prUrl: string | null });
      expect(prs.map((r) => r.prUrl)).toEqual([
        'https://github.com/o/r/pull/1',
        'https://github.com/o/r/pull/1',
      ]);
      expect(ghCalls.filter((c) => c[0] === 'pr' && c[1] === 'create')).toHaveLength(2);
      expect(execCalls.some((c) => c.includes('rate_limit'))).toBe(false);
      expect(existsSync(join(repo, '.ai-sdlc/dispatch'))).toBe(false);
    });

    it('the removed pacing flags are refused as unknown options', async () => {
      const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const exit = vi.spyOn(process, 'exit').mockImplementation(((c?: number) => {
        throw new Error(`exit ${c}`);
      }) as never);
      try {
        await expect(runFileCli(['task', writeTask(), '--pr', '--queue'], deps)).rejects.toThrow(
          /exit 1/,
        );
      } finally {
        err.mockRestore();
        exit.mockRestore();
      }
      expect(ghCalls).toHaveLength(0);
    });
  });

  it('AISDLC-1160: drift runs against the scratchpad source, which refuses on a missing reference', () => {
    const scratch = join(root, 'scratch');
    mkdirSync(scratch);
    const src = join(scratch, 'aisdlc-901 - bad.md');
    writeFileSync(src, '---\nid: AISDLC-901\n---\nSee docs/missing-file.md\n');
    const seen: string[] = [];
    const driftDeps: FileDeps = {
      ...deps,
      drift(id, cwd) {
        const f = join(cwd, 'backlog/tasks/aisdlc-901 - bad.md');
        seen.push(cwd);
        if (!existsSync(f)) return null; // the parent does not contain the source: nothing to check
        const ref = /See (\S+)/.exec(readFileSync(f, 'utf8'))![1];
        return existsSync(join(cwd, ref)) ? null : `backlog-drift: ref-deleted ${ref}`;
      },
    };
    expect(() => fileTask(repo, src, { pr: true }, driftDeps)).toThrow(/ref-deleted/);
    expect(seen[0]).toContain('.worktrees/drift-aisdlc-901');
    expect(existsSync(join(repo, '.worktrees/drift-aisdlc-901'))).toBe(false);
    expect(ghCalls).toHaveLength(0);
  });

  it('helpers', () => {
    expect(() => assertAscii('abc')).not.toThrow();
    const p = join(root, 'weird.md');
    writeFileSync(p, 'id: AISDLC-5\n');
    expect(taskIdOf(p)).toBe('AISDLC-5');
    writeFileSync(p, 'nothing');
    expect(() => taskIdOf(p)).toThrow(/cannot derive/);
    expect(taskIdOf('/x/aisdlc-12.3 - a.md')).toBe('AISDLC-12.3');
    expect(defaultDeps.exec('node', ['-e', '1'], root).status).toBe(0);
  });

  it('taskIdOf accepts nested subtask ids (AISDLC-1467)', () => {
    expect(taskIdOf('/x/ENT-31 - a.md')).toBe('ENT-31');
    expect(taskIdOf('/x/ENT-31.1 - a.md')).toBe('ENT-31.1');
    expect(taskIdOf('/x/ENT-31.1.1 - a.md')).toBe('ENT-31.1.1');
    expect(taskIdOf('/x/ent-31.1.1.2 - a.md')).toBe('ENT-31.1.1.2');
    const p = join(root, 'nested.md');
    for (const [fm, want] of [
      ['id: ENT-31', 'ENT-31'],
      ['id: ENT-31.1', 'ENT-31.1'],
      ['id: ENT-31.1.1', 'ENT-31.1.1'],
      ["id: 'ENT-31.1.1'", 'ENT-31.1.1'],
      ['id: "ENT-31.1.1"', 'ENT-31.1.1'],
    ]) {
      writeFileSync(p, `---\n${fm}\ntitle: t\n---\n`);
      expect(taskIdOf(p)).toBe(want);
    }
  });

  it.skipIf(!CAN_EXEC_TMP)('default validators report failures', () => {
    expect(defaultDeps.dor(join(root, 'nope.md'), root)).toMatch(/^DoR:/);
    // non-git temp dir: backlog-drift cannot pass, so a failure string is returned
    const d = defaultDeps.drift('AISDLC-1', root);
    expect(d === null || d.startsWith('backlog-drift:')).toBe(true);
  });

  describe('no push without --pr, and --check (AISDLC-1579)', () => {
    let cmds: string[][];
    let strict: FileDeps;
    let out: string[];
    let errs: string[];
    let cwd0: string;
    beforeEach(() => {
      cmds = [];
      out = [];
      errs = [];
      strict = {
        exec(cmd, args, c) {
          cmds.push([cmd, ...args]);
          return deps.exec(cmd, args, c);
        },
        drift: () => drift,
        dor: () => dor,
      };
      cwd0 = process.cwd();
      process.chdir(repo);
      vi.spyOn(process.stdout, 'write').mockImplementation(((m: string) => {
        out.push(String(m));
        return true;
      }) as typeof process.stdout.write);
      vi.spyOn(process.stderr, 'write').mockImplementation(((m: string) => {
        errs.push(String(m));
        return true;
      }) as typeof process.stderr.write);
    });
    afterEach(() => {
      process.chdir(cwd0);
      vi.restoreAllMocks();
    });
    const gitMutations = () =>
      cmds.filter((c) => c[0] === 'git' && /^(push|worktree|commit|branch)$/.test(c[1] ?? ''));

    it('task without --pr or --check is refused, runs no git command, keeps the source', async () => {
      const p = writeTask();
      expect(await runFileCli(['task', p], strict)).toBe(1);
      expect(cmds).toEqual([]);
      expect(errs.join('')).toMatch(/--pr.*--check/);
      expect(existsSync(join(repo, p))).toBe(true);
    });

    it.each([
      ['decision', ['decision', 'DEC-0001', '--task-id', 'T-1']],
      ['rebase', ['rebase', 'aisdlc-900']],
      ['adopt-pr', ['adopt-pr', '5', '--id', 'AISDLC-901']],
      ['task --close', ['task', '--close', 'AISDLC-900', '--reason', 'r']],
    ])('%s without --pr is refused before any command', async (_n, argv) => {
      expect(await runFileCli(argv, strict)).toBe(1);
      expect(cmds).toEqual([]);
    });

    it('--check passes a valid draft and creates nothing', async () => {
      const p = writeTask();
      expect(await runFileCli(['task', p, '--check'], strict)).toBe(0);
      expect(out.join('')).toContain('check ok: AISDLC-900');
      expect(gitMutations()).toEqual([]);
      expect(ghCalls).toEqual([]);
      expect(existsSync(join(repo, p))).toBe(true);
      expect(sh(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
      expect(sh(remote, 'branch', '--list')).not.toMatch(/file-/);
    });

    it.each([
      ['non-ASCII name', () => writeTask('aisdlc-900 - café.md'), /non-ASCII/],
      [
        'id on main',
        () => {
          commitMain('backlog/tasks/aisdlc-900 - old.md', '---\nid: AISDLC-900\n---\n');
          return writeTask();
        },
        /already exists on origin\/main/,
      ],
      [
        'drift',
        () => {
          drift = 'backlog-drift: bad ref';
          return writeTask();
        },
        /backlog-drift/,
      ],
      [
        'DoR',
        () => {
          dor = 'DoR: not ready';
          return writeTask();
        },
        /DoR/,
      ],
    ])('--check fails on %s and creates nothing', async (_n, setup, re) => {
      const p = setup();
      expect(await runFileCli(['task', p, '--check'], strict)).toBe(1);
      expect(errs.join('')).toMatch(re);
      expect(gitMutations()).toEqual([]);
      expect(sh(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
      expect(existsSync(join(repo, p))).toBe(true);
    });

    it('--check takes several paths, exits 1 and names the failing one', async () => {
      const a = writeTask('aisdlc-900 - a.md');
      const b = join('backlog/tasks', 'aisdlc-901 - b.md');
      writeFileSync(join(repo, b), '---\nid: AISDLC-901\n---\nbody\n');
      const bad = join('backlog/tasks', 'aisdlc-902 - café.md');
      writeFileSync(join(repo, bad), '---\nid: AISDLC-902\n---\nbody\n');
      expect(await runFileCli(['task', a, b, bad, '--check'], strict)).toBe(1);
      const e = errs.join('');
      expect(e).toContain(`check failed for: ${bad}`);
      expect(e).not.toContain(`check failed for: ${a}`);
      expect(out.join('')).toContain('check ok: AISDLC-901');
      expect(gitMutations()).toEqual([]);
    });

    it('--check with no path is a usage error', async () => {
      expect(await runFileCli(['task', '--check'], strict)).toBe(2);
    });

    it.each([['--update'], ['--fixes-pr=5']])(
      'task with two paths and %s is a usage error',
      async (flag) => {
        expect(await runFileCli(['task', 'a.md', 'b.md', '--pr', flag], strict)).toBe(2);
        expect(gitMutations()).toEqual([]);
      },
    );

    it('task with no path is a usage error', async () => {
      expect(await runFileCli(['task', '--pr'], strict)).toBe(2);
    });

    it('publish itself refuses a no-PR filing when called directly', () => {
      const p = writeTask();
      expect(() => fileTask(repo, p, { pr: false }, strict)).toThrow(FileRefusal);
      expect(gitMutations()).toEqual([]);
    });

    it('--help describes --pr and --check', async () => {
      const logged: string[] = [];
      vi.spyOn(console, 'log').mockImplementation((...m: unknown[]) => {
        logged.push(m.join(' '));
      });
      await runFileCli(['task', '--help'], strict).catch(() => 0);
      const h = [...logged, ...out, ...errs].join('').replace(/\s+/g, ' ');
      expect(h).toMatch(/--pr push the filing branch and open its PR/);
      expect(h).toMatch(/--check validate the task draft/);
    });
  });

  describe('AISDLC-1800 batch filing', () => {
    const task = (n: number, extra = '') => {
      mkdirSync(join(repo, 'backlog/tasks'), { recursive: true });
      const p = `backlog/tasks/aisdlc-${n} - thing.md`;
      writeFileSync(join(repo, p), `---\nid: AISDLC-${n}\n${extra}---\nbody ${n}\n`);
      return p;
    };
    const three = () => [task(900), task(901), task(902)];
    const branch = 'ai-sdlc/file-aisdlc-900-batch-3';
    const files = (ref: string) =>
      sh(remote, 'diff', '--name-only', `main...${ref}`).split('\n').sort();
    let cwd0: string;
    let errs: string[];
    beforeEach(() => {
      errs = [];
      cwd0 = process.cwd();
      process.chdir(repo);
      vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      vi.spyOn(process.stderr, 'write').mockImplementation(((m: string) => {
        errs.push(String(m));
        return true;
      }) as typeof process.stderr.write);
      vi.spyOn(console, 'error').mockImplementation((m: unknown) => {
        errs.push(String(m));
      });
    });
    afterEach(() => {
      process.chdir(cwd0);
      vi.restoreAllMocks();
    });

    it('three valid drafts give one commit, one branch and one PR naming all ids', async () => {
      const paths = three();
      expect(await runFileCli(['task', ...paths, '--pr'], deps)).toBe(0);
      expect(sh(remote, 'branch', '--list', 'ai-sdlc/*').trim()).toBe(branch);
      expect(sh(remote, 'rev-list', '--count', `main..${branch}`)).toBe('1');
      expect(files(branch)).toEqual(paths);
      expect(ghCalls).toHaveLength(1);
      const title = ghCalls[0][ghCalls[0].indexOf('--title') + 1];
      const body = ghCalls[0][ghCalls[0].indexOf('--body') + 1];
      for (const id of ['AISDLC-900', 'AISDLC-901', 'AISDLC-902']) {
        expect(title).toContain(id);
        expect(body).toContain(id);
      }
      expect(isFilingSubject(sh(remote, 'log', '-1', '--format=%s', branch))).toBe(true);
      for (const p of paths) expect(existsSync(join(repo, p))).toBe(false);
    });

    it('one bad draft among three files nothing and lists the failure', async () => {
      const paths = three();
      const bad: FileDeps = {
        ...deps,
        dor: (f) => (f.includes('aisdlc-901') ? 'DoR: not ready' : null),
      };
      expect(await runFileCli(['task', ...paths, '--pr'], bad)).toBe(1);
      expect(errs.join('')).toContain(`${paths[1]}: DoR: not ready`);
      expect(errs.join('')).toContain('1 of 3 failed');
      expect(ghCalls).toEqual([]);
      expect(sh(remote, 'branch', '--list', 'ai-sdlc/*')).toBe('');
      for (const p of paths) expect(existsSync(join(repo, p))).toBe(true);
    });

    it('refuses the same task twice in one batch', () => {
      const p = task(900);
      expect(() => fileTasks(repo, [p, p], { pr: true }, deps)).toThrow(/already in this batch/);
      expect(ghCalls).toEqual([]);
    });

    it('gives every task a brief entry and enqueues them when the filing lands', () => {
      const paths = three();
      fileTasks(repo, paths, { pr: true }, deps);
      const boardDir = join(repo, '.ai-sdlc/dispatch');
      const brief = readFileSync(join(boardDir, 'briefs/tasks-aisdlc-900-batch-3.md'), 'utf8');
      expect(parseBrief(brief).entries.map((e) => e.task)).toEqual([
        'AISDLC-900',
        'AISDLC-901',
        'AISDLC-902',
      ]);
      const enqueued: string[] = [];
      const line = autoEnqueueFiled(boardDir, 7, branch, {
        readTaskOnMain: (id) => `---\nid: ${id}\n---\n`,
        enqueue: (entries) => {
          if (entries[0].taskId === 'AISDLC-901') throw new Error('refused');
          enqueued.push(...entries.map((e) => e.taskId));
        },
      });
      expect(enqueued).toEqual(['AISDLC-900', 'AISDLC-902']);
      expect(line).toBe(
        'auto-enqueued AISDLC-900, AISDLC-902 from tasks-aisdlc-900-batch-3.md (filing #7 landed)',
      );
    });

    it('leaves a blocked-only task out of the brief and says why', () => {
      mkdirSync(join(repo, '.ai-sdlc'), { recursive: true });
      writeFileSync(
        join(repo, '.ai-sdlc/agent-role.yaml'),
        "spec:\n  constraints:\n    blockedPaths:\n      - 'x/**'\n",
      );
      const paths = [task(900), task(901, 'references:\n  - x/y.ts\n')];
      fileTasks(repo, paths, { pr: true }, deps);
      const brief = readFileSync(
        join(repo, '.ai-sdlc/dispatch/briefs/tasks-aisdlc-900-batch-2.md'),
        'utf8',
      );
      expect(parseBrief(brief).entries.map((e) => e.task)).toEqual(['AISDLC-900']);
      expect(errs.join('')).toContain('AISDLC-901 not briefed or enqueued');
    });

    it.each(['AISDLC-900', 'AISDLC-901', 'AISDLC-902'])(
      'rebase on %s keeps the other tasks in the pull request',
      (id) => {
        const paths = three();
        fileTasks(repo, paths, { pr: true, brief: false }, deps);
        commitMain('other.md', 'main moves\n');
        const r = fileRebase(repo, id, { pr: true }, deps);
        expect(r.branch).toBe(branch);
        expect(files(branch)).toEqual(paths);
        expect(sh(remote, 'merge-base', '--is-ancestor', 'main', branch)).toBe('');
      },
    );

    it('--update on a later task of an open batch corrects it on the batch branch', () => {
      fileTasks(repo, three(), { pr: true, brief: false }, deps);
      const source = join(root, 'aisdlc-902 - thing.md');
      writeFileSync(source, '---\nid: AISDLC-902\n---\nfixed\n');
      const r = fileTask(repo, source, { pr: true, update: true }, deps);
      expect(r.branch).toBe(branch);
      expect(sh(remote, 'show', `${branch}:backlog/tasks/aisdlc-902 - thing.md`)).toContain(
        'fixed',
      );
      expect(files(branch)).toHaveLength(3);
    });

    it('a call with one file keeps the branch name and title', async () => {
      expect(await runFileCli(['task', task(900), '--pr'], deps)).toBe(0);
      expect(sh(remote, 'branch', '--list', 'ai-sdlc/*').trim()).toBe('ai-sdlc/file-aisdlc-900');
      expect(ghCalls[0][ghCalls[0].indexOf('--title') + 1]).toBe(
        'chore(docs): file backlog task AISDLC-900 (AISDLC-900)',
      );
    });

    it('shortens a subject too long for a commit header', () => {
      const ids = Array.from({ length: 11 }, (_, i) => `AISDLC-${1789 + i}`);
      const subject = filingBatchSubject(ids);
      expect(subject).toBe('chore(docs): file 11 backlog tasks AISDLC-1789..AISDLC-1799');
      expect(isFilingSubject(`${subject} (#12)`)).toBe(true);
    });
  });

  it('CLI maps refusals to exit 1 and errors to exit 2', async () => {
    const prev = process.cwd();
    process.chdir(repo);
    const quiet = (f: () => Promise<number>) => {
      const w = process.stderr.write.bind(process.stderr);
      process.stderr.write = (() => true) as typeof process.stderr.write;
      return f().finally(() => {
        process.stderr.write = w;
      });
    };
    try {
      expect(await quiet(() => runFileCli(['task', 'backlog/tasks/aisdlc-1 - café.md']))).toBe(1);
      expect(
        await quiet(() => runFileCli(['decision', 'DEC-0009', '--task-id', 'T-1', '--pr'])),
      ).toBe(1);
      expect(await quiet(() => runFileCli(['rebase', 'nothere', '--pr']))).toBe(2);
    } finally {
      process.chdir(prev);
    }
  });
});

describe('driftRefusal (AISDLC-1148)', () => {
  const r = (status: number, stdout: string) => ({ status, stdout, stderr: '' });
  it('ignores warnings and info even when the tool exits 1', () => {
    expect(
      driftRefusal(r(1, JSON.stringify([{ severity: 'warning' }, { severity: 'info' }]))),
    ).toBe(null);
  });
  it('refuses on an error-severity issue', () => {
    expect(
      driftRefusal(r(1, JSON.stringify([{ severity: 'error', message: 'dead ref' }]))),
    ).toMatch(/1 error-severity.*dead ref/);
  });
  it('falls back to the exit code when the report is unreadable', () => {
    expect(driftRefusal(r(0, 'not json'))).toBe(null);
    expect(driftRefusal(r(1, 'boom'))).toMatch(/^backlog-drift: boom/);
    expect(driftRefusal(r(1, '{}'))).toMatch(/^backlog-drift:/);
    expect(driftRefusal(r(0, '{}'))).toBe(null);
    expect(driftRefusal(r(0, '[null]'))).toBe(null);
  });
});
