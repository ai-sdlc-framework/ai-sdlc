import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ExecResult, Runner } from '../runtime/exec.js';
import { markBodyForRefresh, runReleaseContentCheckCli } from './release-content-check.js';

const ok = (stdout: string): ExecResult => ({ code: 0, stdout, stderr: '' }) as ExecResult;

function runnerFor(
  files: { filename: string; status: string }[],
  blob: (path: string, ref: string) => string,
  compareCode = 0,
): Runner {
  return (async (_cmd: string, args: string[]) => {
    const url = args[1] ?? '';
    if (url.includes('/compare/')) {
      return compareCode === 0
        ? ok(files.map((f) => JSON.stringify(f)).join('\n'))
        : ({ code: 1, stdout: '', stderr: 'boom' } as ExecResult);
    }
    const m = /contents\/(.+)\?ref=(\w+)/.exec(url)!;
    const text = blob(m[1], m[2]);
    return ok(JSON.stringify({ type: 'file', content: Buffer.from(text).toString('base64') }));
  }) as unknown as Runner;
}

const argv = ['--base', 'aaaa', '--head', 'bbbb', '--repository', 'o/r'];

async function run(runner: Runner, args = argv) {
  const errs: string[] = [];
  const code = await runReleaseContentCheckCli({ argv: args, runner, stderr: (t) => errs.push(t) });
  return { code, err: errs.join('') };
}

describe('cli-release-content-check', () => {
  it('passes a changelog-only release', async () => {
    const r = await run(runnerFor([{ filename: 'CHANGELOG.md', status: 'modified' }], () => 'x'));
    expect(r.code).toBe(0);
  });

  it('names the offending path', async () => {
    const r = await run(
      runnerFor(
        [
          { filename: 'CHANGELOG.md', status: 'modified' },
          { filename: 'src/evil.ts', status: 'modified' },
        ],
        () => 'x',
      ),
    );
    expect(r.code).toBe(1);
    expect(r.err).toContain('src/evil.ts');
  });

  it('fails closed when the file list cannot be read', async () => {
    const r = await run(runnerFor([], () => '', 1));
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/failing closed/);
  });

  it('refuses an empty change list', async () => {
    const r = await run(runnerFor([], () => ''));
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/no files/);
  });

  it('refuses non-version content changes in a package manifest', async () => {
    const r = await run(
      runnerFor([{ filename: 'pipeline-cli/package.json', status: 'modified' }], (_p, ref) =>
        ref === 'aaaa' ? '{"version":"1.0.0"}' : '{"version":"1.0.1","scripts":{"x":"y"}}',
      ),
    );
    expect(r.code).toBe(1);
    expect(r.err).toContain('pipeline-cli/package.json');
  });

  it('prints usage when arguments are missing', async () => {
    const r = await run(
      runnerFor([], () => ''),
      ['--base', 'a'],
    );
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/usage/);
  });

  it('summarises more than five offenders', async () => {
    const files = Array.from({ length: 7 }, (_, i) => ({ filename: `f${i}.ts`, status: 'added' }));
    const r = await run(runnerFor(files, () => 'x'));
    expect(r.err).toMatch(/\+2 more/);
  });
});

describe('cli-release-content-check --open-release-pr (AISDLC-1963)', () => {
  const PARENT = 'aaaa';
  const HEAD = 'bbbb';
  const parentPkg = JSON.stringify({ version: '1.0.0', bin: { 'cli-evals': 'bin/e.mjs' } });
  const stalePkg = JSON.stringify({ version: '1.1.0', bin: {} });
  const goodPkg = JSON.stringify({ version: '1.1.0', bin: { 'cli-evals': 'bin/e.mjs' } });
  let dir: string;
  let outputs: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'release-refresh-'));
    outputs = join(dir, 'out');
    writeFileSync(outputs, '');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function release(headPkg: string, prs: unknown[] = [{ number: 7, body: 'notes' }]) {
    const calls: string[][] = [];
    const runner = (async (_cmd: string, args: string[]) => {
      calls.push(args);
      const url = args[1];
      if (url.includes('/pulls?')) return ok(JSON.stringify(prs));
      if (url.includes('/git/ref/')) return ok(`${HEAD}\n`);
      if (url.includes('/compare/main...')) return ok(`${PARENT}\n`);
      if (url.includes('/compare/')) {
        return ok(JSON.stringify({ filename: 'pipeline-cli/package.json', status: 'modified' }));
      }
      if (url.includes('/contents/')) {
        const text = url.endsWith(`ref=${PARENT}`) ? parentPkg : headPkg;
        return ok(JSON.stringify({ type: 'file', content: Buffer.from(text).toString('base64') }));
      }
      return ok('{}');
    }) as unknown as Runner;
    const writes = () => calls.filter((a) => a.includes('--method'));
    return { runner, writes };
  }

  async function check(runner: Runner, extra: string[] = []) {
    const errs: string[] = [];
    const code = await runReleaseContentCheckCli({
      argv: ['--open-release-pr', '--repository', 'o/r', ...extra],
      runner,
      stderr: (t) => errs.push(t),
      stdout: () => {},
      env: { GITHUB_OUTPUT: outputs },
    });
    return { code, err: errs.join('') };
  }

  it('requests a refresh for a head that lacks a bin entry of its parent', async () => {
    const gh = release(stalePkg);
    const r = await check(gh.runner, ['--request-refresh']);
    expect(r.code).toBe(0);
    expect(readFileSync(outputs, 'utf8')).toBe('refresh=true\n');
    expect(gh.writes()).toHaveLength(1);
    expect(gh.writes()[0]).toContain('repos/o/r/pulls/7');
    expect(gh.writes()[0].at(-1)).toBe(`body=notes\n<!-- ai-sdlc:release-refresh ${HEAD} -->`);
  });

  it('requests no refresh and writes nothing for a correct head', async () => {
    const gh = release(goodPkg);
    const r = await check(gh.runner, ['--request-refresh']);
    expect(r.code).toBe(0);
    expect(readFileSync(outputs, 'utf8')).toBe('');
    expect(gh.writes()).toHaveLength(0);
  });

  it('fails the second check and names the file and key', async () => {
    const gh = release(stalePkg);
    const r = await check(gh.runner);
    expect(r.code).toBe(1);
    expect(r.err).toContain('pipeline-cli/package.json: key "bin.cli-evals"');
    expect(gh.writes()).toHaveLength(0);
  });

  it('keeps the allowlist refusing the stale head', async () => {
    const r = await run(release(stalePkg).runner, [
      '--base',
      PARENT,
      '--head',
      HEAD,
      '--repository',
      'o/r',
    ]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('bin.cli-evals');
  });

  it('does nothing without an open release PR', async () => {
    const gh = release(stalePkg, []);
    expect((await check(gh.runner, ['--request-refresh'])).code).toBe(0);
    expect(gh.writes()).toHaveLength(0);
  });

  it('throws when GitHub cannot be read', async () => {
    const runner = (async () => ({ code: 1, stdout: '', stderr: 'boom' })) as unknown as Runner;
    await expect(check(runner)).rejects.toThrow(/boom/);
  });

  it('keeps one marker in the body', () => {
    const once = markBodyForRefresh('notes\n', 'aaaa');
    expect(markBodyForRefresh(once, 'bbbb')).toBe('notes\n<!-- ai-sdlc:release-refresh bbbb -->');
  });
});
