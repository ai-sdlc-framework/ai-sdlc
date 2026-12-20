import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DISK_REPORT_FILE,
  collectDiskReport,
  describeMetric,
  formatValue,
  isCrossed,
  parsePluginProcesses,
  readDiskReport,
  refreshDiskReport,
} from './disk-report.js';
import { readDiskGrowth, type WatchdogContext } from './handoff-readers.js';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function put(path: string, text = 'x'): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function fixture(): { repoRoot: string; boardDir: string; home: string; ps: string } {
  const root = mkdtempSync(join(tmpdir(), 'disk-'));
  roots.push(root);
  const repoRoot = join(root, 'repo');
  const home = join(root, 'home');
  const boardDir = join(repoRoot, '.ai-sdlc', 'dispatch');
  put(join(boardDir, 'reconcile.log'), 'a'.repeat(5000));
  put(join(repoRoot, '.worktrees', 'aisdlc-1', 'src.ts'), 'a'.repeat(5000));
  put(join(repoRoot, '.worktrees', 'aisdlc-1', 'node_modules', 'p', 'i.js'), 'a'.repeat(9000));
  linkSync(
    join(repoRoot, '.worktrees', 'aisdlc-1', 'src.ts'),
    join(repoRoot, '.worktrees', 'aisdlc-1', 'again.ts'),
  );
  const cache = join(home, '.claude', 'plugins', 'cache', 'mkt', 'ai-sdlc');
  for (const v of ['0.40.0', '0.44.0', '0.51.0', '0.52.0']) put(join(cache, v, 'plugin.json'));
  put(
    join(home, '.claude', 'plugins', 'installed_plugins.json'),
    JSON.stringify({ plugins: { 'ai-sdlc@mkt': [{ version: '0.52.0' }] } }),
  );
  const ps = `  42 /bin/node ${cache}/0.44.0/node_modules/@ai-sdlc/pipeline-cli/bin/cli-hierarchy.mjs webhook serve --board-dir ${boardDir} --scan true\n  43 /bin/node /elsewhere/cli-dispatch.mjs --board-dir /x\n`;
  return { repoRoot, boardDir, home, ps };
}

describe('disk report (AISDLC-1646)', () => {
  it('measures board and machine figures against limits', () => {
    const f = fixture();
    const r = collectDiskReport({ ...f, psOutput: f.ps });
    const by = Object.fromEntries(r.metrics.map((m) => [m.key, m]));
    expect(by.worktreeCount!.value).toBe(1);
    expect(by.worktreeBytes!.detail).toContain('node_modules');
    // The hard link counts once; node_modules is apart.
    expect(by.worktreeBytes!.value).toBeLessThan(32 * 1024);
    expect(by.logBytes!.value).toBeGreaterThan(0);
    expect(by.pluginVersions!.value).toBe(4);
    expect(isCrossed(by.pluginVersions!)).toBe(true);
    expect(describeMetric(by.pluginVersions!)).toContain('limit 3');
    expect(r.oldProcesses).toEqual([
      expect.objectContaining({
        pid: 42,
        version: '0.44.0',
        installed: '0.52.0',
        restart: `cli-hierarchy restart --all --board-dir ${f.boardDir}`,
      }),
    ]);
    expect(r.prunableVersions.map((p) => p.split('/').pop()).sort()).toEqual(['0.40.0', '0.51.0']);
  });

  it('marks a walk that ran out of time as partial', () => {
    const f = fixture();
    expect(collectDiskReport({ ...f, psOutput: '', budgetMs: -1 }).partial).toBe(true);
  });

  it('refreshes the stored report hourly and feeds the watchdog row', () => {
    const f = fixture();
    const now = new Date('2026-12-16T12:00:00Z');
    const opts = { ...f, now, ps: () => f.ps };
    expect(readDiskGrowth({ boardDir: f.boardDir } as WatchdogContext)).toEqual([]);
    expect(refreshDiskReport(opts)).toBe(true);
    expect(refreshDiskReport(opts)).toBe(false);
    expect(refreshDiskReport({ ...opts, now: new Date(now.getTime() + 3_700_000) })).toBe(true);
    expect(JSON.parse(readFileSync(join(f.boardDir, DISK_REPORT_FILE), 'utf8'))).toHaveProperty(
      'metrics',
    );
    const items = readDiskGrowth({ boardDir: f.boardDir } as WatchdogContext);
    expect(items.map((i) => i.id.split(':')[0]).sort()).toEqual(['oldProcess', 'pluginVersions']);
    expect(items.find((i) => i.id.startsWith('pluginVersions'))!.detail).toContain('plugins');
    expect(readDiskReport('/nowhere')).toBeUndefined();
    utimesSync(f.boardDir, now, now);
  });

  it('formats units and ignores processes without a board', () => {
    expect(formatValue(3, 'days')).toBe('3 day(s)');
    expect(formatValue(2 * 1024 ** 3, 'bytes')).toBe('2.0 GiB');
    expect(
      parsePluginProcesses('1 node /x/plugins/cache/m/ai-sdlc/0.1.0/bin/cli-usage.mjs'),
    ).toEqual([]);
  });
});

describe('parsePluginProcesses parsing (CodeQL 284, 285)', () => {
  const dir = '/h/.claude/plugins/cache/m/ai-sdlc/1.2.3';

  it('reads the path, version and board dir in both flag forms', () => {
    const want = [{ pid: 7, version: '1.2.3', path: dir, boardDir: '/r/my board' }];
    for (const flag of ['--board-dir ', '--board-dir=']) {
      const line = ` 7 node ${dir}/bin/cli-board.mjs ${flag}/r/my board --port 1`;
      expect(parsePluginProcesses(line)).toEqual(want);
    }
  });

  it('skips lines without a cli script or a board dir value', () => {
    expect(parsePluginProcesses(`7 node ${dir}/bin/cli-.mjs --board-dir /r`)).toEqual([]);
    expect(parsePluginProcesses(`7 node ${dir}/bin/cli-a.mjs --board-dir `)).toEqual([]);
    expect(parsePluginProcesses(`7 node ${dir}/bin/cli-a.mjs --board-directory /r`)).toEqual([]);
  });

  it.each([
    `1 ${'plugins/cache/'.repeat(7200)}`,
    `1 ${'plugins/cache/a/ai-sdlc/1.1.1/'.repeat(3400)} --board-dir /r`,
    `1 ${dir}/${'cli-'.repeat(25_000)} --board-dir /r`,
    `1 ${'--board-dir '.repeat(8400)}\u2028`,
  ])('handles hostile input %# in under 100 ms', (line) => {
    const start = performance.now();
    parsePluginProcesses(line);
    expect(performance.now() - start).toBeLessThan(100);
  });
});
