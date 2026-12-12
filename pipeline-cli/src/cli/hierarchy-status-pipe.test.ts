import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const pkg = path.resolve(__dirname, '..', '..');
const built = existsSync(path.join(pkg, 'dist', 'cli', 'exit-flush.js'));

// AISDLC-1550: `process.exit` cut a piped reader at 64 KB, and `status --json` carried the whole watchdog report.
describe.skipIf(!built)('cli-hierarchy status --json through a pipe (AISDLC-1550)', () => {
  const board = (): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'status-pipe-'));
    const b = path.join(dir, '.ai-sdlc', 'dispatch');
    mkdirSync(b, { recursive: true });
    return b;
  };

  it('delivers output larger than 64 KB complete through a pipe (shim exit)', () => {
    const script = `
      import { exitAfterFlush } from ${JSON.stringify(path.join(pkg, 'dist', 'cli', 'exit-flush.js'))};
      process.stdout.write(JSON.stringify({ blob: 'x'.repeat(300000) }) + '\\n');
      exitAfterFlush(0);
    `;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      maxBuffer: 10_000_000,
    });
    expect(r.stdout.length).toBeGreaterThan(65_536);
    expect(JSON.parse(r.stdout).blob).toHaveLength(300000);
  });

  it('keeps the watchdog section small with 7,000 open items and still reports the gap count', () => {
    const b = board();
    const items = Array.from({ length: 7000 }, (_, i) => ({
      id: `esc-${i}-${'p'.repeat(40)}`,
      since: '2026-12-01T00:00:00.000Z',
      ageSeconds: 100_000 + i,
      detail: 'd'.repeat(40),
      gap: true,
    }));
    const report = {
      schemaVersion: 'v1',
      startedAt: '2026-12-12T00:00:00.000Z',
      durationMs: 5,
      boardDir: b,
      rows: [
        {
          id: 'escalation-to-answer',
          name: 'escalation to answer',
          owner: 'planner',
          outcome: 'escalation',
          repairId: null,
          limitSeconds: 3600,
          limitSource: 'rule',
          pending: items,
          gaps: items.length,
        },
      ],
      cap: { cap: 1, limitedBy: 'x', queued: 0, inflight: 0 },
      load: {},
      usage: '',
      heldPrs: [],
      openGaps: items.length,
      deliveries: items.map((i) => ({ row: 'escalation-to-answer', item: i.id, state: 'sent' })),
    };
    writeFileSync(path.join(b, 'watchdog-report.json'), JSON.stringify(report));
    expect(JSON.stringify(report).length).toBeGreaterThan(1_000_000);
    const r = spawnSync(
      process.execPath,
      [path.join(pkg, 'bin', 'cli-hierarchy.mjs'), 'status', '--json', '--board-dir', b],
      { encoding: 'utf8', maxBuffer: 10_000_000 },
    );
    expect(r.stdout.length).toBeLessThan(65_536);
    const out = JSON.parse(r.stdout.trim().split('\n').pop()!);
    expect(out.watchdog.rows[0].gaps).toBe(7000);
    expect(out.watchdog.rows[0].pendingCount).toBe(7000);
    expect(out.watchdog.rows[0].pending.length).toBeLessThanOrEqual(10);
    expect(out.watchdog.openGaps).toBe(7000);
    expect(out.watchdog.deliveriesCount).toBe(7000);
  });
});
