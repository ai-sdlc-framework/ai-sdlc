import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  CODEX_GUARD_HOOKS,
  CODEX_MIN_VERSION,
  codexModelsNeeded,
  codexPreflight,
  type CodexPreflightOptions,
} from './preflight.js';

const REPO = resolve(fileURLToPath(import.meta.url), '../../../..');
const STUB = join(REPO, 'pipeline-cli/scripts/stub-codex.mjs');
const MODELS = ['gpt-6-luna', 'gpt-6.3-astra'];

/**
 * The fork PR sandbox mounts the workspace `noexec`, so the stub cannot start
 * there. A stub that lost its execute bit still fails.
 */
const STUB_ON_NOEXEC =
  (statSync(STUB).mode & 0o111) !== 0 &&
  (spawnSync(STUB, { stdio: 'ignore' }).error as NodeJS.ErrnoException | undefined)?.code ===
    'EACCES';
const itStub = it.skipIf(STUB_ON_NOEXEC);

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'codex-preflight-test-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(cfg: Record<string, unknown> = {}, opts: Partial<CodexPreflightOptions> = {}) {
  const file = join(dir, 'stub.json');
  writeFileSync(file, JSON.stringify(cfg));
  const result = codexPreflight({
    projectDir: dir,
    models: MODELS,
    codexBin: STUB,
    env: { ...process.env, STUB_CODEX: file },
    ...opts,
  });
  const calls = existsSync(`${file}.calls`) ? readFileSync(`${file}.calls`, 'utf-8') : '';
  return { ...result, calls, failed: result.checks.find((c) => c.status === 'fail') };
}

describe('codexPreflight', () => {
  itStub('passes a guarded Codex and makes the denied call last', () => {
    const result = run();
    expect(result.ok).toBe(true);
    expect(result.checks.map((c) => [c.name, c.status])).toEqual([
      ['version', 'pass'],
      ['hooks', 'pass'],
      ['models', 'pass'],
      ['denied-call', 'pass'],
    ]);
    const last = JSON.parse(result.calls.trim().split('\n').at(-1)!) as string[];
    expect(last[0]).toBe('exec');
    expect(last).toContain('gpt-6-luna');
  });

  itStub.each([
    ['an old version', { version: 'codex-cli 0.176.9' }, /0\.176\.9 is older than the minimum/],
    ['an unreadable version', { version: 'codex-cli next' }, /version cannot be read/],
    ['a pre-release', { version: 'codex-cli 0.178.0-alpha.1' }, /version cannot be read/],
  ])('refuses %s and runs nothing else', (_name, cfg, cause) => {
    const result = run(cfg);
    expect(result.ok).toBe(false);
    expect(result.failed?.detail).toMatch(cause);
    expect(result.failed?.nextStep).toBeTruthy();
    expect(result.checks).toHaveLength(1);
  });

  itStub.each(['exit', 'error', 'unknown-shape'])(
    'refuses an unreadable hook list (%s)',
    (mode) => {
      const result = run({ appServer: mode });
      expect(result.ok).toBe(false);
      expect(result.failed?.name).toBe('hooks');
      expect(result.failed?.detail).toMatch(/hook list cannot be read/);
      expect(result.calls).not.toContain('"exec"');
    },
  );

  itStub.each([
    ['missing', /parent-on-main\.sh is missing/],
    ['disabled', /parent-on-main\.sh is disabled/],
    ['untrusted', /parent-on-main\.sh is untrusted/],
    ['modified', /parent-on-main\.sh changed since it was trusted/],
  ])('refuses a %s guard', (state, cause) => {
    const result = run({ guards: { 'parent-on-main.sh': state } });
    expect(result.ok).toBe(false);
    expect(result.failed?.name).toBe('hooks');
    expect(result.failed?.detail).toMatch(cause);
  });

  itStub(
    'does not count a guard registered behind a matcher, and repeats the Codex warning once',
    () => {
      const result = run({
        matcher: 'Bash',
        warnings: ['skipping plugin hook', 'skipping plugin hook'],
      });
      expect(result.failed?.detail).toMatch(
        /enforce-role-tools\.sh is missing.*skipping plugin hook$/,
      );
    },
  );

  itStub('refuses a needed model that is not offered', () => {
    const result = run({ models: ['gpt-6-luna'] });
    expect(result.ok).toBe(false);
    expect(result.failed?.detail).toMatch(/does not offer gpt-6\.3-astra/);
    expect(result.calls).not.toContain('"exec"');
  });

  itStub('refuses an unreadable model list and an empty need', () => {
    expect(run({ models: null }).failed?.detail).toMatch(/model list cannot be read.*signed out/);
    expect(run({}, { models: [] }).failed?.detail).toMatch(/no model list/);
  });

  itStub('refuses when the harmless call runs', () => {
    const result = run({ exec: 'run' });
    expect(result.ok).toBe(false);
    expect(result.failed?.detail).toMatch(/the guards must deny ran/);
  });

  itStub('refuses when no guard answers the harmless call', () => {
    const result = run({ exec: 'silent' });
    expect(result.ok).toBe(false);
    expect(result.failed?.detail).toMatch(/no guard denied the call \(codex exec exited 0\)/);
  });

  itStub('warns on a newer version and passes', () => {
    const result = run({ version: 'codex-cli 0.180.0' });
    expect(result.ok).toBe(true);
    expect(result.checks[0]).toMatchObject({ status: 'warn' });
    expect(result.checks[0]?.detail).toMatch(/newer than the last tested/);
  });

  itStub('runs every free check for doctor and skips the call', () => {
    const result = run(
      { guards: { 'parent-on-main.sh': 'untrusted' } },
      { deniedCall: false, stopAtFailure: false },
    );
    expect(result.checks.map((c) => c.name)).toEqual(['version', 'hooks', 'models']);
    expect(result.calls).not.toContain('"exec"');
  });

  it('reports an absent codex', () => {
    const result = run({}, { codexBin: join(dir, 'no-codex') });
    expect(result).toMatchObject({ installed: false, ok: false });
    expect(result.failed?.nextStep).toContain(CODEX_MIN_VERSION);
  });
});

describe('codexModelsNeeded', () => {
  it('names each model of the committed table once, weakest first', () => {
    const table = readFileSync(join(REPO, '.ai-sdlc/model-routing.yaml'), 'utf-8');
    expect(codexModelsNeeded(dir, { readBaseTable: () => table })).toEqual({
      ok: true,
      models: ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'],
    });
  });

  it('gives the reason when there is no table', () => {
    execFileSync('git', ['init', '-q', dir]);
    expect(codexModelsNeeded(dir)).toEqual({ ok: false, reason: 'no-table' });
  });
});

/** Shipped files: what npm publishes and the two plugins, tests left out. */
function shipped(rel: string): string[] {
  return readdirSync(join(REPO, rel), { withFileTypes: true }).flatMap((e) => {
    const path = `${rel}/${e.name}`;
    if (/^(node_modules|dist|__.*|fixtures)$/.test(e.name)) return [];
    if (e.isDirectory()) return shipped(path);
    return /\.test\.[mc]?[jt]sx?$/.test(e.name) ? [] : [path];
  });
}

describe('shipped code', () => {
  const files = [
    'pipeline-cli/src',
    'pipeline-cli/bin',
    'orchestrator/src',
    'ai-sdlc-plugin',
    'codex-plugin',
    '.agents',
    'scripts',
  ].flatMap(shipped);

  it('never passes the trust bypass flag and never writes a trust record', () => {
    // Split so that this list does not match itself.
    const forbidden = new RegExp(
      ['bypass-hook' + '-trust', 'trusted_' + '(content_)?hash', 'hooks\\.' + 'state'].join('|') +
        '|config/(value/write|batch' +
        'Write)',
    );
    expect(files.length).toBeGreaterThan(500);
    expect(files.filter((f) => forbidden.test(readFileSync(join(REPO, f), 'utf-8')))).toEqual([]);
  });

  it('checks the guards the generator registers', () => {
    const generated = readFileSync(join(REPO, 'codex-plugin/hooks/hooks.json'), 'utf-8');
    const names = [...generated.matchAll(/hooks\/([\w-]+\.sh)/g)].map((m) => m[1]).sort();
    expect([...CODEX_GUARD_HOOKS].sort()).toEqual(names);
  });
});
