import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  assertParentClean,
  changedPathsOf,
  parentDirtyMessage,
  PARENT_DIRTY_CAUSE,
  parentUpkeepMode,
  runParentUpkeep,
} from './00-parent-upkeep.js';
import { FakeRunner, ok } from '../__test-helpers/fake-runner.js';

describe('parentUpkeepMode (AISDLC-981)', () => {
  it('runs inline standalone, asserts under a hierarchy session', () => {
    expect(parentUpkeepMode({})).toBe('inline');
    expect(parentUpkeepMode({ AI_SDLC_HIERARCHY_SESSION: 'alpha' })).toBe('assert');
  });
  it('the flag overrides either way', () => {
    expect(
      parentUpkeepMode({ AI_SDLC_HIERARCHY_SESSION: 'a', AI_SDLC_PARENT_UPKEEP: 'inline' }),
    ).toBe('inline');
    expect(parentUpkeepMode({ AI_SDLC_PARENT_UPKEEP: 'assert' })).toBe('assert');
  });
});

describe('usage ledger is ignored (AISDLC-1166)', () => {
  it('developer-honesty.jsonl is git-ignored so Step 0.5 never sees it as untracked', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const out = execFileSync('git', ['check-ignore', '.ai-sdlc/usage/developer-honesty.jsonl'], {
      cwd: root,
      encoding: 'utf-8',
    });
    expect(out.trim()).toBe('.ai-sdlc/usage/developer-honesty.jsonl');
  });
});

describe('runParentUpkeep worktree sweep (AISDLC-1108)', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'upkeep-'));
    mkdirSync(join(dir, '.worktrees', 'gone-1'), { recursive: true });
    const fake = new FakeRunner()
      .on(/^git worktree list --porcelain/, ok(`worktree ${join(dir, '.worktrees', 'gone-1')}\n`))
      .on(/^git -C .+ rev-parse --abbrev-ref HEAD/, ok('ai-sdlc/gone-1\n'))
      .on(/^git -C .+ rev-parse HEAD/, ok('sha\n'))
      .on(/^git -C .+ status/, ok(''))
      .on(/^git worktree remove/, ok())
      .on(/^gh pr list/, ok(JSON.stringify([{ number: 1, state: 'CLOSED', mergedAt: null }])))
      .on(/^git .*(status|diff|ls-files)/, ok(''))
      .on(/./, ok(''));
    return { dir, fake };
  };
  const run = (dir: string, fake: FakeRunner, skipSweep: boolean) =>
    runParentUpkeep({
      workDir: dir,
      runner: fake.toRunner(),
      pluginScriptsDir: dir,
      exists: () => false,
      skipSweep,
    });

  it('sweeps a closed worktree, logging the disposition', async () => {
    const { dir, fake } = setup();
    try {
      const r = await run(dir, fake, false);
      expect(r.swept).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('hands the sweep result to triage and survives a throwing hook (AISDLC-1645)', async () => {
    const { dir, fake } = setup();
    try {
      const seen: unknown[] = [];
      const warned: string[] = [];
      const r = await runParentUpkeep({
        workDir: dir,
        runner: fake.toRunner(),
        pluginScriptsDir: dir,
        exists: () => false,
        logger: { info: () => {}, warn: (m) => warned.push(m) },
        onSwept: (kept) => {
          seen.push(kept);
          throw new Error('boom');
        },
      });
      expect(r.ok).toBe(true);
      expect(seen).toEqual([[]]);
      expect(warned).toContain('worktree triage dispatch failed: boom');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('skipSweep leaves the worktrees alone', async () => {
    const { dir, fake } = setup();
    try {
      const r = await run(dir, fake, true);
      expect(r.swept).toBe(0);
      expect(fake.calls.some((c) => c.args.join(' ').startsWith('worktree remove'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('runParentUpkeep with untracked files (AISDLC-1710)', () => {
  const RUNTIME = [
    '.claude/memory/planner.md',
    'artifacts/_orchestrator/events.jsonl',
    'artifacts/_governance/audit.jsonl',
    '.ai-sdlc/usage/ledger.jsonl',
    '.ai-sdlc/context/snapshot.json',
  ];
  const STALE = 'backlog/tasks/aisdlc-7 - done.md';
  const upkeep = async (untracked: string[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'upkeep-untracked-'));
    for (const f of [...untracked, STALE]) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      writeFileSync(join(dir, f), `content of ${f}`);
    }
    const fake = new FakeRunner()
      .on(/^git ls-files/, ok([...untracked, STALE].join('\n')))
      .on(
        /^git ls-tree origin\/main --name-only backlog\/completed\/$/,
        ok('backlog/completed/aisdlc-7 - done.md\n'),
      )
      .on(/^git ls-tree origin\/main/, ok(`${STALE}\n`))
      .on(/^git show/, ok(`content of ${STALE}`))
      .on(/./, ok(''));
    const warned: string[] = [];
    const result = await runParentUpkeep({
      workDir: dir,
      runner: fake.toRunner(),
      pluginScriptsDir: dir,
      exists: () => false,
      skipSweep: true,
      logger: { info: () => {}, warn: (m) => warned.push(m) },
    });
    const after = untracked.map((f) => readFileSync(join(dir, f), 'utf8'));
    const pruned = !existsSync(join(dir, STALE));
    rmSync(dir, { recursive: true, force: true });
    return { result, fake, warned, after, pruned };
  };

  for (const file of RUNTIME) {
    it(`accepts ${file}: syncs, prunes and leaves it unchanged`, async () => {
      const { result, fake, warned, after, pruned } = await upkeep([file]);
      expect(result).toEqual({ ok: true, swept: 0 });
      expect(warned).toEqual([]);
      expect(pruned).toBe(true);
      expect(after).toEqual([`content of ${file}`]);
      expect(fake.calls.some((c) => c.args.includes(file))).toBe(false);
      expect(
        fake.calls.some((c) => ['add', 'rm', 'mv', 'commit', 'clean'].includes(c.args[0])),
      ).toBe(false);
    });
  }

  it('reports another untracked file without refusing or suggesting git clean', async () => {
    const { result, warned, after, pruned } = await upkeep(['notes/scratch.txt']);
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.notice).toContain('notes/scratch.txt');
    expect(warned.join('\n')).toContain('queued work continues');
    expect(warned.join('\n')).not.toContain('git clean');
    expect(pruned).toBe(true);
    expect(after).toEqual(['content of notes/scratch.txt']);
  });
});

describe('assertParentClean with a tracked change (AISDLC-1346)', () => {
  const runnerFor = (status: string) => {
    const r = new FakeRunner();
    r.on(/rev-parse --abbrev-ref/, ok('main\n'));
    r.on(/status --porcelain/, ok(status));
    r.on(/merge-base/, ok(''));
    return r;
  };

  for (const file of ['.ai-sdlc/agent-role.yaml', 'src/a b.ts']) {
    it(`refuses a dirty ${file}, names it, advises a pull request and carries the cause`, async () => {
      const res = await assertParentClean('/p', runnerFor(` M ${file}\n`).toRunner());
      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.reason).toContain(file);
      expect(res.reason).toContain('pull request');
      expect(res.cause).toBe(PARENT_DIRTY_CAUSE);
      expect(PARENT_DIRTY_CAUSE).toBe('parent-dirty');
    });
  }

  it('accepts a clean parent', async () => {
    expect((await assertParentClean('/p', runnerFor('').toRunner())).ok).toBe(true);
  });

  it('parses renames and truncates long lists', () => {
    expect(changedPathsOf('R  a.ts -> b.ts\n M c.ts\n')).toEqual(['b.ts', 'c.ts']);
    const many = Array.from({ length: 12 }, (_, i) => `f${i}`);
    expect(parentDirtyMessage(many)).toContain('and 2 more');
    expect(parentDirtyMessage([])).toContain('unknown');
  });
});
