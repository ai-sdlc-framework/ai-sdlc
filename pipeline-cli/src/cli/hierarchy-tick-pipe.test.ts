import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const pkg = path.resolve(__dirname, '..', '..');
const dist = (p: string): string => path.join(pkg, 'dist', p);
const built = existsSync(dist('cli/exit-flush.js'));

const SWEEP =
  '[step-0-sweep] ai-sdlc/aisdlc-1542-x: keep-unsaved at /repo/.worktrees/aisdlc-1542; not removed';

/** The dispatch module's rule (`hooks/hierarchy/dispatch.ts`): the last non-empty stdout line is the result. */
const parseResult = (stdout: string): unknown => {
  try {
    return JSON.parse(stdout.trim().split('\n').filter(Boolean).pop() ?? '');
  } catch {
    return null;
  }
};

/*
 * AISDLC-1659: the 2026-12-12 `[step-0-sweep]` tick failures. 20,000 queued watchdog messages made the tick's
 * one JSON line about 6 MB, `process.exit` cut the pipe at 64 KB and the run still exited 0. The module could
 * not parse the cut line and reported the first stdout line, which was the sweep's. Fixed by AISDLC-1550.
 */
describe.skipIf(!built)('tick result larger than the pipe buffer (AISDLC-1659)', () => {
  let board: string;

  beforeAll(() => {
    board = mkdtempSync(path.join(tmpdir(), 'tick-pipe-'));
    const dir = path.join(board, 'message-requests');
    mkdirSync(dir);
    for (let i = 0; i < 1000; i++) {
      const id = `1797106621658-${i.toString(36)}`;
      const at = '2026-12-12T20:17:01.658Z';
      writeFileSync(
        path.join(dir, `${id}.json`),
        JSON.stringify({ id, to: 'ai-sdlc-planner', text: 'w'.repeat(200), at }),
      );
    }
  });

  afterAll(() => rmSync(board, { recursive: true, force: true }));

  /** A tick's stdout: the sweep line, then the result line; `exit` is how the shim leaves. */
  const runTick = (exit: 'process.exit(0)' | 'exitAfterFlush(0)') => {
    const script = `
      import { exitAfterFlush } from ${JSON.stringify(dist('cli/exit-flush.js'))};
      import { settleMessageRequests } from ${JSON.stringify(dist('hierarchy/message-request.js'))};
      console.info(${JSON.stringify(SWEEP)});
      const messageRequests = settleMessageRequests(${JSON.stringify(board)});
      process.stdout.write(JSON.stringify({ blockers: [], messageRequests }) + '\\n');
      ${exit};
    `;
    return spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      maxBuffer: 10_000_000,
    });
  };

  it('a result cut at 64 KB does not parse and the sweep line is the first line', () => {
    const full = runTick('exitAfterFlush(0)').stdout;
    expect(full.length).toBeGreaterThan(65_536);
    const cut = full.slice(0, 65_536);
    expect(parseResult(cut)).toBeNull();
    expect(cut.split('\n')[0]).toBe(SWEEP);
  });

  // Pipe writes are asynchronous on this platform, so the cut itself reproduces.
  it.runIf(process.platform === 'darwin')('process.exit cuts the result and still exits 0', () => {
    const r = runTick('process.exit(0)');
    expect(r.status).toBe(0);
    expect(parseResult(r.stdout)).toBeNull();
    expect(r.stdout.split('\n')[0]).toBe(SWEEP);
  });

  it('the shim exit delivers the whole result', () => {
    const r = runTick('exitAfterFlush(0)');
    expect(parseResult(r.stdout)).toMatchObject({ blockers: [] });
  });
});
