import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildProductionCheckAdapters,
  checkCodex,
  DOCTOR_CHECKS,
  type DoctorCheckAdapters,
} from './doctor-checks.js';

const REPO = resolve(fileURLToPath(import.meta.url), '../../../../..');
const STUB = join(REPO, 'pipeline-cli/scripts/stub-codex.mjs');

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

/** A project whose origin/main holds the committed model table. */
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'doctor-codex-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      stdio: 'ignore',
    });
  git('init', '-q');
  mkdirSync(join(dir, '.ai-sdlc'));
  writeFileSync(
    join(dir, '.ai-sdlc/model-routing.yaml'),
    readFileSync(join(REPO, '.ai-sdlc/model-routing.yaml')),
  );
  git('add', '.ai-sdlc');
  git('commit', '-qm', 'table', '--no-verify');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function doctor(
  cfg: Record<string, unknown> = {},
  over: Partial<DoctorCheckAdapters> = {},
  codexDeniedCall?: boolean,
) {
  const file = join(dir, 'stub.json');
  writeFileSync(file, JSON.stringify(cfg));
  const adapters: DoctorCheckAdapters = {
    ...buildProductionCheckAdapters(),
    codexBin: STUB,
    env: { ...process.env, STUB_CODEX: file, CODEX_HOME: join(dir, 'codex-home') },
    ...over,
  };
  const results = checkCodex({ projectDir: dir, adapters, codexDeniedCall });
  const calls = existsSync(`${file}.calls`) ? readFileSync(`${file}.calls`, 'utf-8') : '';
  return { results, calls };
}

/** `Codex hooks: ...` -> `hooks`: every result shares the registry id, the title names the check. */
const nameOf = (title: string) => /^Codex ([a-z-]+):/.exec(title)?.[1];

const severities = (r: ReturnType<typeof doctor>) =>
  r.results.map((x) => [nameOf(x.title), x.severity]);

function installPlugin(marketplace: string, version: string, manifest?: object) {
  const root = join(dir, 'codex-home/plugins/cache', marketplace, 'ai-sdlc', version);
  const file = join(root, '.codex-plugin/plugin.json');
  mkdirSync(dirname(file), { recursive: true });
  if (manifest) writeFileSync(file, JSON.stringify(manifest));
}

describe('doctor: codex', () => {
  it('is registered', () => {
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('codex');
  });

  it('reports one skipped pass without Codex', () => {
    for (const codexBin of [join(dir, 'no-codex'), undefined]) {
      expect(doctor({}, { codexBin }).results).toEqual([
        { id: 'codex', severity: 'pass', title: 'codex is not installed: Codex checks skipped' },
      ]);
    }
  });

  itStub('reports a healthy install and calls no model by default', () => {
    installPlugin('ai-sdlc-codex', '1.0.0', { _generated: 'yes' });
    const r = doctor();
    expect(severities(r)).toEqual([
      ['version', 'pass'],
      ['hooks', 'pass'],
      ['models', 'pass'],
    ]);
    expect(r.results.every((x) => x.id === 'codex')).toBe(true);
    expect(r.calls).not.toContain('"exec"');
  });

  itStub('makes the denied call only on request', () => {
    const r = doctor({}, {}, true);
    expect(severities(r).at(-1)).toEqual(['denied-call', 'pass']);
    expect(r.calls).toContain('"exec"');
  });

  itStub('only warns about guards where the plugin was never installed in Codex', () => {
    const r = doctor({ guards: { 'enforce-role-tools.sh': 'missing' } });
    expect(severities(r)).toContainEqual(['hooks', 'warn']);
  });

  itStub('fails untrusted hooks and names the missing step', () => {
    installPlugin('ai-sdlc-codex', '1.0.0', { _generated: 'yes' });
    const r = doctor({ guards: { 'enforce-role-tools.sh': 'untrusted' } });
    const hooks = r.results.find((x) => nameOf(x.title) === 'hooks');
    expect(hooks?.severity).toBe('fail');
    expect(hooks?.title).toContain('enforce-role-tools.sh is untrusted');
    expect(hooks?.remediation).toContain('Trust all and continue');
  });

  itStub('warns about an old imported plugin', () => {
    installPlugin('ai-sdlc-local', '0.29.0');
    const found = doctor().results.find((x) => x.title.includes('old imported'));
    expect(found?.severity).toBe('warn');
    expect(found?.title).toContain('ai-sdlc@ai-sdlc-local 0.29.0');
    expect(found?.remediation).toContain('codex plugin remove ai-sdlc@ai-sdlc-local');
  });

  itStub('warns, not fails, on models where the project has no Codex table', () => {
    execFileSync('git', ['-C', dir, 'update-ref', '-d', 'refs/remotes/origin/main']);
    const models = doctor().results.find((x) => nameOf(x.title) === 'models');
    expect(models?.severity).toBe('warn');
    expect(models?.title).toContain('no-table');
  });
});
