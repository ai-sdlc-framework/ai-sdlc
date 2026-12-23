import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import type { HierarchyDeps } from './types.js';
import {
  ensureWebhookSecretFile,
  redactWebhookSecrets,
  resolveWebhookSecret,
  webhookSecretPath,
} from './webhook-secret.js';
import { installForwarder } from './webhook-forwarder.js';
import { formatWebhookStatus, webhookGate, webhookStatus, webhookUp } from './webhook.js';

let home: string;
let board: string;
let lines: string[];
beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'whs-home-'));
  board = mkdtempSync(path.join(os.tmpdir(), 'whs-board-'));
  lines = [];
});
afterEach(() => {
  removeFixtureDir(home);
  removeFixtureDir(board);
});

const ctx = (env: NodeJS.ProcessEnv = {}, boardDir = board) => ({
  boardDir,
  env: { HOME: home, ...env },
});
const mk = (env: NodeJS.ProcessEnv = {}): HierarchyDeps =>
  ({
    ...ctx(env),
    cwd: board,
    log: (l: string) => lines.push(l),
    isAlive: () => false,
    isPortFree: () => true,
    run: (f: string) =>
      f === 'gh'
        ? { status: 0, stdout: 'o/r\n', stderr: '' }
        : { status: 0, stdout: '', stderr: '' },
  }) as unknown as HierarchyDeps;
const record = (feed: unknown): void =>
  writeFileSync(path.join(board, 'webhook.json'), JSON.stringify({ pid: 1, port: 9, feed }));

describe('webhook secret file (AISDLC-1705)', () => {
  it('creates a private 32-byte secret once, different per repository (AC2)', () => {
    const other = path.join(board, 'second');
    expect(ensureWebhookSecretFile(ctx())).toBe(true);
    expect(ensureWebhookSecretFile(ctx({}, other))).toBe(true);
    const file = webhookSecretPath(ctx())!;
    const first = resolveWebhookSecret(ctx()).secret!;
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(resolveWebhookSecret(ctx({}, other)).secret).not.toBe(first);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(ensureWebhookSecretFile(ctx())).toBe(false);
    expect(resolveWebhookSecret(ctx()).secret).toBe(first);
    expect(readdirSync(path.dirname(file))).toHaveLength(2);
  });

  it('prefers the file over the variable, except for the tunnel feed (AC3, AC6)', () => {
    const env = { AI_SDLC_WEBHOOK_SECRET: 'old' };
    expect(resolveWebhookSecret(ctx(env))).toEqual({ secret: 'old', source: 'env' });
    expect(resolveWebhookSecret(ctx())).toEqual({ source: 'none' });
    ensureWebhookSecretFile(ctx());
    expect(resolveWebhookSecret(ctx(env)).source).toBe('file');
    expect(resolveWebhookSecret(ctx(env), 'tunnel')).toEqual({ secret: 'old', source: 'env' });
    record({ kind: 'tunnel' });
    expect(resolveWebhookSecret(ctx(env)).secret).toBe('old');
    expect(resolveWebhookSecret(ctx(env), 'gh-forward').source).toBe('file');
  });

  it('uses only the variable when there is no home directory', () => {
    const c = { boardDir: board, env: { AI_SDLC_WEBHOOK_SECRET: 'x' } };
    expect(webhookSecretPath(c)).toBeUndefined();
    expect(ensureWebhookSecretFile(c)).toBe(false);
    expect(resolveWebhookSecret(c).secret).toBe('x');
  });

  const put = (content: string, mode: number): string => {
    const file = webhookSecretPath(ctx())!;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
    chmodSync(file, mode);
    return file;
  };

  it.each([
    ['group readable', () => put('s3cretvalue\n', 0o640), /group or others can read it/],
    ['world readable', () => put('s3cretvalue\n', 0o604), /group or others can read it/],
    ['empty', () => put('', 0o600), /it is empty/],
    [
      'a symbolic link',
      () => {
        const target = path.join(home, 'target');
        writeFileSync(target, 's3cretvalue\n', { mode: 0o600 });
        const file = webhookSecretPath(ctx())!;
        mkdirSync(path.dirname(file), { recursive: true });
        symlinkSync(target, file);
        return file;
      },
      /symbolic link/,
    ],
    [
      'a directory',
      () => mkdirSync(webhookSecretPath(ctx())!, { recursive: true, mode: 0o700 }),
      /not a regular file/,
    ],
  ])('refuses a file that is %s, and does not fall back (AC5)', (_name, make, message) => {
    make();
    const deps = mk({ AI_SDLC_WEBHOOK_SECRET: 'envvalue' });
    const r = resolveWebhookSecret(deps);
    expect(r.secret).toBeUndefined();
    expect(r.refusal).toMatch(message);
    expect(() => ensureWebhookSecretFile(deps)).toThrow(message);
    const status = formatWebhookStatus(webhookStatus(deps));
    expect(status).toMatch(message);
    expect(status).not.toMatch(/s3cretvalue|envvalue/);
    expect(() => webhookUp(deps, undefined, vi.fn())).toThrow(message);
    expect(webhookGate(deps).class).toBe('none');
  });

  it('works with the file and no variable, for a board that records no feed (AC6)', () => {
    ensureWebhookSecretFile(ctx());
    expect(formatWebhookStatus(webhookStatus(mk()))).toBe('webhook: off (not running)');
    const spawner = vi.fn();
    webhookUp(mk(), undefined, spawner);
    expect(spawner).toHaveBeenCalled();
    expect(lines.join('\n')).not.toContain(resolveWebhookSecret(ctx()).secret);
  });

  it('keeps the tunnel feed on the variable and creates no file (AC6)', () => {
    record({ kind: 'tunnel' });
    webhookUp(mk({ AI_SDLC_WEBHOOK_SECRET: 'x' }), undefined, vi.fn());
    expect(resolveWebhookSecret(ctx(), 'gh-forward')).toEqual({ source: 'none' });
  });

  it('prints no file secret off macOS, and redacts it from any text (AC7)', () => {
    ensureWebhookSecretFile(ctx());
    const { secret } = resolveWebhookSecret(ctx());
    installForwarder(mk(), secret, 9, 'linux');
    expect(lines.join('\n')).toContain(`"$(cat '${webhookSecretPath(ctx())}')"`);
    expect(lines.join('\n')).not.toContain(secret);
    expect(redactWebhookSecrets(ctx({ AI_SDLC_WEBHOOK_SECRET: 'old' }), `${secret} old`)).toBe(
      '[redacted] [redacted]',
    );
  });

  it('is the only module that reads the variable (AC1)', () => {
    const src = path.resolve(__dirname, '..');
    const readers = (readdirSync(src, { recursive: true }) as string[]).filter(
      (f) =>
        f.endsWith('.ts') &&
        !f.endsWith('.test.ts') &&
        /env(\.AI_SDLC_WEBHOOK_SECRET\b|\[WEBHOOK_SECRET_ENV\]|\[['"]AI_SDLC_WEBHOOK_SECRET)/.test(
          readFileSync(path.join(src, f), 'utf-8'),
        ),
    );
    expect(readers).toEqual([path.join('hierarchy', 'webhook-secret.ts')]);
  });
});
