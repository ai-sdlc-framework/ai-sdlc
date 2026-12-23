/**
 * The webhook secret of one repository (AISDLC-1705). This module is the only reader of
 * `AI_SDLC_WEBHOOK_SECRET`; everything else calls {@link resolveWebhookSecret}.
 *
 * With the `gh-forward` feed (or no recorded feed) the secret file wins over the variable,
 * so a process started with an old variable cannot bring the old value back. With the
 * `tunnel` feed the variable is used, because the hook on GitHub was set up with it.
 *
 * The file is `~/.ai-sdlc/webhook-secrets/<board-dir-name>-<hash>`: one per repository,
 * outside the working tree, mode 0600.
 */

import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { trimDashes } from './watchdog-job.js';

export const WEBHOOK_SECRET_ENV = 'AI_SDLC_WEBHOOK_SECRET';

/** What this module needs: the board that names the repository, and the environment. */
export interface SecretContext {
  boardDir: string;
  env: NodeJS.ProcessEnv;
}

export interface WebhookSecret {
  /** Absent when there is none, or when the file is refused. */
  secret?: string;
  source: 'file' | 'env' | 'none';
  /** Why the secret file cannot be used; nothing else is used in its place. */
  refusal?: string;
}

/** `<board-dir-name>-<short hash of its absolute path>`: the per-repository name. */
export function boardSlug(boardDir: string): string {
  const abs = path.resolve(boardDir);
  const hash = createHash('sha1').update(abs).digest('hex').slice(0, 8);
  const name = trimDashes(
    path
      .basename(abs)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-'),
  );
  return `${name ? `${name}-` : ''}${hash}`;
}

/** Where the secret file of this repository lives; undefined when there is no home directory. */
export function webhookSecretPath(ctx: SecretContext): string | undefined {
  const home = ctx.env.HOME || ctx.env.USERPROFILE;
  return home ? path.join(home, '.ai-sdlc', 'webhook-secrets', boardSlug(ctx.boardDir)) : undefined;
}

/** The feed kind recorded in the board's `webhook.json`, when there is one. */
function recordedFeedKind(boardDir: string): string | undefined {
  try {
    const s = JSON.parse(readFileSync(path.join(boardDir, 'webhook.json'), 'utf-8')) as {
      feed?: { kind?: unknown };
    };
    return typeof s.feed?.kind === 'string' ? s.feed.kind : undefined;
  } catch {
    return undefined;
  }
}

/** The secret in the file; `refusal` when it may not be used; neither when there is no file. */
export function readWebhookSecretFile(file: string): { secret?: string; refusal?: string } {
  const refuse = (why: string): { refusal: string } => ({
    refusal: `webhook secret file ${file} is refused: ${why}`,
  });
  try {
    if (lstatSync(file).isSymbolicLink()) {
      return refuse('it is a symbolic link; replace it with a regular file of mode 0600');
    }
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const st = fstatSync(fd);
      if (!st.isFile()) return refuse('it is not a regular file');
      if (process.platform !== 'win32' && st.mode & 0o044) {
        return refuse(`group or others can read it; run: chmod 600 "${file}"`);
      }
      const secret = readFileSync(fd, 'utf-8').trim();
      return secret ? { secret } : refuse('it is empty; delete it and run `webhook up`');
    } finally {
      closeSync(fd);
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'ENOENT' ? {} : refuse(`it cannot be read (${code ?? 'unknown error'})`);
  }
}

/**
 * The secret this repository uses now. `feed` is the feed kind about to be used; absent reads
 * the recorded one.
 */
export function resolveWebhookSecret(ctx: SecretContext, feed?: string): WebhookSecret {
  const env = ctx.env[WEBHOOK_SECRET_ENV];
  const fromEnv: WebhookSecret = env ? { secret: env, source: 'env' } : { source: 'none' };
  if ((feed ?? recordedFeedKind(ctx.boardDir)) === 'tunnel') return fromEnv;
  const file = webhookSecretPath(ctx);
  if (!file) return fromEnv;
  const { secret, refusal } = readWebhookSecretFile(file);
  if (refusal) return { source: 'file', refusal };
  return secret ? { secret, source: 'file' } : fromEnv;
}

/** Write `secret` to a private temporary file next to `file` and return its path. */
function writePrivate(file: string, secret: string): string {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, `${secret}\n`, { flag: 'wx', mode: 0o600 });
  return tmp;
}

export const newWebhookSecret = (): string => randomBytes(32).toString('hex');

/** Replace the secret file atomically. */
export function writeWebhookSecretFile(file: string, secret: string): void {
  renameSync(writePrivate(file, secret), file);
}

/**
 * Create a random secret file when the repository has none. Returns true when this call
 * created it.
 * @throws when an existing file is refused.
 */
export function ensureWebhookSecretFile(ctx: SecretContext): boolean {
  const file = webhookSecretPath(ctx);
  if (!file) return false;
  const current = readWebhookSecretFile(file);
  if (current.refusal) throw new Error(current.refusal);
  if (current.secret) return false;
  const tmp = writePrivate(file, newWebhookSecret());
  try {
    // A link fails when another process created the file first, so none is overwritten.
    linkSync(tmp, file);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Remove the secret from text: `--secret <v>`, `--secret=<v>`, `AI_SDLC_WEBHOOK_SECRET=<v>` and any literal. */
export function redactSecrets(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text
    .replace(/(--secret(?:=|\s+))\S+/g, '$1[redacted]')
    .replace(/(AI_SDLC_WEBHOOK_SECRET\s*=\s*)\S+/g, '$1[redacted]');
  for (const s of secrets) if (s) out = out.split(s).join('[redacted]');
  return out;
}

/** Redact every secret this board can know of: the file and the variable. */
export function redactWebhookSecrets(ctx: SecretContext, text: string): string {
  const file = webhookSecretPath(ctx);
  return redactSecrets(text, [
    file ? readWebhookSecretFile(file).secret : undefined,
    ctx.env[WEBHOOK_SECRET_ENV],
  ]);
}
