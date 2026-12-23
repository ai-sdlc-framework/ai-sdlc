import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogger, type Logger } from './logger.js';
import { createStructuredConsoleLogger } from './structured-logger.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orchestrator-log-'));
  vi.stubEnv('AI_SDLC_LOG_DIR', dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function run(log: Logger): string[] {
  log.stage('load');
  log.stageEnd('load');
  log.info('hello');
  log.error('broken');
  log.summary();
  const [name] = readdirSync(dir);
  expect(name).toMatch(/^orchestrator-\d{4}-\d{2}-\d{2}\.jsonl$/);
  return readFileSync(join(dir, name!), 'utf8')
    .trim()
    .split('\n')
    .map((l) => (JSON.parse(l) as { msg: string }).msg);
}

describe('the orchestrator log file', () => {
  it('receives what the plain console logger prints, without changing the console', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(run(createLogger())).toEqual([
      'stage start',
      'stage end',
      'hello',
      'broken',
      'pipeline summary',
    ]);
    expect(out).toHaveBeenCalledWith('[ai-sdlc] hello');
  });

  it('receives what the structured console logger prints', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(run(createStructuredConsoleLogger())).toEqual([
      'stage:start:load',
      'stage:end:load',
      'hello',
      'broken',
      'pipeline-summary',
    ]);
    expect(String(out.mock.calls[2]![0])).toContain('"message":"hello"');
  });
});
