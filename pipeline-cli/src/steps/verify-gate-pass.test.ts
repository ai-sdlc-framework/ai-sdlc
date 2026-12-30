/**
 * AISDLC-1845: one local test run serves both the verification and the push. Runs the real
 * gate scripts in a throwaway repository; only the package suites are stubbed.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CAN_EXEC_TMP } from '../__test-helpers/can-exec-tmp.js';
import { defaultRunner, type Runner } from '../runtime/exec.js';
import { runVerifyCommands } from './verify-commands.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPTS = [
  'check-pr-patch-coverage.mjs',
  'list-coverage-packages.mjs',
  'pre-push-patch-coverage.mjs',
  'record-patch-gate-pass.mjs',
];

let dir: string;
let root: string;
let env: NodeJS.ProcessEnv;
let pnpmLog: string;

function write(file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

function git(...args: string[]): void {
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, env });
}

/** Coverage for the one changed line: hit or missed. */
function coverage(hits: number): void {
  const loc = { start: { line: 1 }, end: { line: 1 } };
  write(
    'pkg/coverage/coverage-final.json',
    JSON.stringify({ [join(root, 'pkg/src/a.ts')]: { statementMap: { 0: loc }, s: { 0: hits } } }),
  );
}

/** Package suites and root checks are stubbed; git and the gate scripts run for real. */
const runner: Runner = async (cmd, args, opts) => {
  const line = args[1] ?? '';
  const stubbed = cmd === 'pnpm' || (cmd === 'sh' && !line.startsWith('node scripts/check-pr-'));
  if (stubbed) return { code: cmd === 'pnpm' ? 1 : 0, stdout: '', stderr: '' };
  return defaultRunner(cmd, args, opts);
};

const verify = () =>
  runVerifyCommands({
    commands: ['pnpm test'],
    cwd: root,
    runner,
    slotsRoot: join(dir, 'slots'),
    slotDeps: { log: () => {} },
  });

function push() {
  const r = spawnSync(process.execPath, ['scripts/pre-push-patch-coverage.mjs'], {
    cwd: root,
    env,
    encoding: 'utf-8',
  });
  const ran = existsSync(pnpmLog) ? readFileSync(pnpmLog, 'utf-8') : '';
  return { code: r.status, out: `${r.stdout}${r.stderr}`, ran };
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-pass-')));
  root = join(dir, 'repo');
  pnpmLog = join(dir, 'pnpm.log');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'pnpm'), `#!/bin/sh\necho "$@" >> '${pnpmLog}'\n`);
  chmodSync(join(bin, 'pnpm'), 0o755);
  env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && !k.startsWith('AI_SDLC_')),
  );
  // AISDLC-1901: the scrub must not point the child at the operator's record or logs.
  env['AI_SDLC_RUNS_DIR'] = join(dir, 'runs');
  env['AI_SDLC_LOG_DIR'] = join(dir, 'logs');
  env['PATH'] = `${bin}${delimiter}${env['PATH']}`;
  write('.gitignore', 'coverage/\ndist/\n');
  // the gate refuses to run unslotted; this slot is always free
  write(
    'pipeline-cli/dist/runtime/verify-slots.js',
    "export const verifySlotsRoot = () => '';\n" +
      'export const acquireVerifySlot = async () => ({ workers: 1, release() {} });\n',
  );
  write('.ai-sdlc/patch-coverage.yaml', 'target: 90\ntolerance: 1\n');
  write('pkg/package.json', JSON.stringify({ name: 'pkg', scripts: { 'test:coverage': 'x' } }));
  for (const s of SCRIPTS) {
    mkdirSync(join(root, 'scripts'), { recursive: true });
    copyFileSync(join(REPO, 'scripts', s), join(root, 'scripts', s));
  }
  git('init', '-q');
  git('config', 'user.email', 't@example.invalid');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  write('pkg/src/a.ts', 'export const a = 1;\n');
  git('add', '-A');
  git('commit', '-qm', 'change');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('verification and push share one test run (AISDLC-1845)', () => {
  it('a push after a passing verification starts no test run', async () => {
    coverage(1);
    const run = await verify();
    expect(run.ok).toBe(true);
    const pushed = push();
    expect(pushed.code).toBe(0);
    expect(pushed.out).toContain('already passed the gate');
    expect(pushed.ran).toBe('');
  }, 60_000);

  it('the pipeline order serves the push: status edit, verify, lifecycle commit', async () => {
    write('backlog/tasks/t.md', 'status: To Do\n');
    git('add', '-A');
    git('commit', '-qm', 'task');
    // step 4 rewrites the status and leaves it uncommitted; a fix round leaves the ledger
    write('backlog/tasks/t.md', 'status: In Progress\n');
    write('.ai-sdlc/reviews/t.jsonl', '{}\n');
    coverage(1);
    expect((await verify()).ok).toBe(true);
    // ship: task move and ledger commit, then the push
    rmSync(join(root, 'backlog/tasks/t.md'));
    write('backlog/completed/t.md', 'status: Done\n');
    git('add', '-A');
    git('commit', '-qm', 'finalize');
    const pushed = push();
    expect(pushed.code).toBe(0);
    expect(pushed.out).toContain('already passed the gate');
    expect(pushed.ran).toBe('');
  }, 60_000);

  // the push runs a fake pnpm from the temp directory
  it.skipIf(!CAN_EXEC_TMP)(
    'verification reports a coverage failure with the gate message',
    async () => {
      coverage(0);
      const run = await verify();
      expect(run.ok).toBe(false);
      const pushed = push();
      expect(pushed.code).toBe(1);
      expect(pushed.ran).not.toBe('');
      const message = run.failing!.tail.split('\n').filter((l) => l.startsWith('[patch-coverage]'));
      expect(message.join('\n')).toContain('[patch-coverage] FAIL: patch coverage 0.00%');
      for (const line of message) expect(pushed.out).toContain(line);
    },
    60_000,
  );

  // the push runs a fake pnpm from the temp directory
  it.skipIf(!CAN_EXEC_TMP)(
    'a verification of a dirty worktree records nothing',
    async () => {
      coverage(1);
      write('stray.txt', 'x\n');
      expect((await verify()).ok).toBe(true);
      rmSync(join(root, 'stray.txt'));
      expect(push().ran).not.toBe('');
    },
    60_000,
  );
});
