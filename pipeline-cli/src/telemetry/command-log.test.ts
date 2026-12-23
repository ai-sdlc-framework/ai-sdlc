import { EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOGGER } from '../types.js';
import { installCommandLog } from './command-log.js';

const dir = mkdtempSync(join(tmpdir(), 'command-log-'));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const records = (): Array<Record<string, unknown>> =>
  readFileSync(join(dir, readdirSync(dir)[0]!), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);

describe('the pipeline-cli log', () => {
  it('records how a command ended, a crash, and the default logger lines', () => {
    vi.stubEnv('AI_SDLC_LOG_DIR', dir);
    const proc = new EventEmitter();
    installCommandLog(proc, { argv: ['node', '/x/bin/cli-file.mjs', 'task'] });
    proc.emit('uncaughtExceptionMonitor', new Error('boom'));
    proc.emit('exit', 1);
    proc.emit('exit', 0);
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    DEFAULT_LOGGER.info('one');
    DEFAULT_LOGGER.warn('two');
    DEFAULT_LOGGER.error('three');
    DEFAULT_LOGGER.progress('01-validate', 'validating');
    expect(out.mock.calls).toEqual([['one'], ['[ai-sdlc-progress] 01-validate: validating']]);
    expect(records().map((r) => [r.component, r.level, r.msg])).toEqual(
      [
        ['error', 'command crashed'],
        ['warn', 'command finished'],
        ['info', 'command finished'],
        ['info', 'one'],
        ['warn', 'two'],
        ['error', 'three'],
        ['info', 'validating'],
      ].map((r) => ['pipeline-cli', ...r]),
    );
    expect(records()[1]!.attrs).toMatchObject({ name: 'cli-file', sub: 'task', exitCode: 1 });
    rmSync(dir, { recursive: true, force: true });
  });

  it('does nothing without a command name', () => {
    const proc = new EventEmitter();
    installCommandLog(proc, { argv: ['node'] });
    expect(proc.eventNames()).toEqual([]);
  });
});
