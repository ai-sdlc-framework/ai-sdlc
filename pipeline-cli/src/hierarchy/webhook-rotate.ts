/**
 * `cli-hierarchy webhook rotate-secret` (AISDLC-1705): write a new secret file, restart this
 * repository's receiver and forwarder, and succeed only once a signed delivery through GitHub
 * is accepted. On failure the previous secret is put back. No message carries a secret.
 */

import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { ACCEPTED_FILE } from '../dispatch/webhook-receiver.js';
import type { HierarchyDeps } from './types.js';
import { FORWARDER_HOOK_URL, forwarderPlistPath, resolveRepo } from './webhook-forwarder.js';
import {
  newWebhookSecret,
  readWebhookSecretFile,
  redactSecrets,
  WEBHOOK_SECRET_ENV,
  webhookSecretPath,
  writeWebhookSecretFile,
  resolveWebhookSecret,
} from './webhook-secret.js';
import { readState, stopWebhook, webhookUp } from './webhook.js';

/** Rounds of "ping the forwarder hook, then wait for the receiver to accept a delivery". */
export const ROTATE_VERIFY_ROUNDS = 15;
const ROUND_MS = 4000;

/** The secret the installed forwarder was started with, for a repository with no file yet. */
function installedSecret(deps: HierarchyDeps): string | undefined {
  try {
    const plist = readFileSync(forwarderPlistPath(deps), 'utf-8');
    return /<string>--secret<\/string>\s*<string>([^<]*)<\/string>/
      .exec(plist)?.[1]
      ?.replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  } catch {
    return undefined;
  }
}

/** Ping the forwarder's `cli` hook so GitHub sends a signed delivery through the forwarder. */
function pingForwarderHook(deps: HierarchyDeps, repo: string): void {
  const api = (...args: string[]) => deps.run('gh', ['api', ...args], { cwd: deps.cwd });
  const list = api(`repos/${repo}/hooks`, '--paginate');
  if (list?.status !== 0) return;
  try {
    const hooks = JSON.parse(list.stdout || '[]') as {
      id?: number;
      name?: string;
      config?: { url?: string };
    }[];
    for (const h of hooks) {
      if (h.name === 'cli' && h.config?.url === FORWARDER_HOOK_URL && typeof h.id === 'number') {
        api('-X', 'POST', `repos/${repo}/hooks/${h.id}/pings`);
      }
    }
  } catch {
    /* an unreadable reply: the next round asks again */
  }
}

/** Whether the restarted receiver accepts a correctly signed delivery. */
async function deliveryAccepted(deps: HierarchyDeps, repo: string): Promise<boolean> {
  const marker = path.join(deps.boardDir, ACCEPTED_FILE);
  for (let i = 0; i < ROTATE_VERIFY_ROUNDS; i += 1) {
    await deps.sleep(ROUND_MS / 2);
    if (existsSync(marker)) return true;
    pingForwarderHook(deps, repo);
    await deps.sleep(ROUND_MS / 2);
    if (existsSync(marker)) return true;
  }
  return false;
}

/** Stop both processes and start them again with the secret now on disk. */
function restart(deps: HierarchyDeps): void {
  stopWebhook(deps);
  // A marker left by the old receiver must not count.
  rmSync(path.join(deps.boardDir, ACCEPTED_FILE), { force: true });
  webhookUp(deps, undefined, undefined, { kind: 'gh-forward' });
}

/** @throws with a message that holds no secret; the previous secret is restored first. */
export async function rotateWebhookSecret(
  deps: HierarchyDeps,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  const feed = readState(deps.boardDir)?.feed;
  if (feed?.kind !== 'gh-forward' || feed.pid !== undefined) {
    throw new Error(
      'rotate-secret needs the supervised gh-forward feed (`webhook up --feed gh-forward`). ' +
        `For a tunnel or a hand-started forwarder change ${WEBHOOK_SECRET_ENV} and the hook yourself.`,
    );
  }
  if (platform !== 'darwin') {
    throw new Error('rotate-secret needs launchd to restart the forwarder (macOS only)');
  }
  const file = webhookSecretPath(deps);
  if (!file) throw new Error('no home directory: there is nowhere to keep the secret file');
  const current = readWebhookSecretFile(file);
  if (current.refusal) throw new Error(current.refusal);
  const previous = current.secret ?? installedSecret(deps) ?? resolveWebhookSecret(deps).secret;
  const repo = resolveRepo(deps);

  const next = newWebhookSecret();
  writeWebhookSecretFile(file, next);
  let failure: string;
  try {
    restart(deps);
    if (await deliveryAccepted(deps, repo)) {
      deps.log(`webhook secret rotated for ${repo}: a signed delivery was accepted`);
      return;
    }
    failure = 'no signed delivery was accepted';
  } catch (e) {
    failure = redactSecrets((e as Error).message, [next, previous]);
  }

  let restored: string;
  try {
    // With no previous secret there is nothing to put back, so the new one stays.
    if (previous) writeWebhookSecretFile(file, previous);
    restart(deps);
    restored = previous
      ? 'the previous secret was restored and the receiver and forwarder restarted'
      : 'there was no previous secret, so the new one is kept and both processes restarted';
  } catch (e) {
    restored =
      `restoring also failed: ${redactSecrets((e as Error).message, [next, previous])}; ` +
      'run `cli-hierarchy webhook up --feed gh-forward`';
  }
  throw new Error(`webhook secret not rotated: ${failure}; ${restored}`);
}
