/**
 * Self-repair of the `gh webhook forward` feed (AISDLC-1299). When the feed is down or
 * degraded because the forwarder is dead or silent, the dispatch tick restarts the launchd
 * job and rewrites the agent file when it is out of date, before any decision is opened.
 * Only a launchd-supervised `gh-forward` feed on macOS is touched; tunnels and `none` never are.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { HierarchyDeps } from './types.js';
import {
  agentPath,
  forwarderArgs,
  forwarderLabel,
  forwarderPlistPath,
  installForwarder,
  ForwarderPersistError,
  forwarderAgentAlive,
  agentDomain,
  deleteStaleCliHooks,
  describeFailure,
  forwarderLogFailing,
  renderPlist,
  resolveRealGh,
  resolveRepo,
} from './webhook-forwarder.js';
import { redactSecrets, redactWebhookSecrets, resolveWebhookSecret } from './webhook-secret.js';
import { readState, recordFeed, type WebhookHealth } from './webhook.js';

/** One recorded repair attempt (kept in the health state file; never carries a secret). */
export interface RepairAttempt {
  at: string;
  action: 'kickstart' | 'reinstall' | 'adopt' | 'blocked';
  ok: boolean;
  detail?: string;
  /** Stale `cli` hooks this attempt deleted. */
  removedHooks?: number;
  /** Why this attempt deleted none. */
  hookNote?: string;
}

/** What the tick needs from a repair implementation. */
export interface WebhookRepair {
  /** Whether this feed and reading call for a repair. */
  eligible: (h: WebhookHealth) => boolean;
  /** Perform one repair step. */
  run: () => RepairAttempt;
  /** The redacted tail of the forwarder log. */
  logTail: () => string;
}

/** Minutes of silence-independent limits: at most 3 repairs in 60 min, 5 min apart. */
export const REPAIR_MAX_ATTEMPTS = 3;
export const REPAIR_WINDOW_MIN = 60;
export const REPAIR_MIN_GAP_MIN = 5;

export { redactSecrets };

const unxml = (s: string): string =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The `--secret` value an installed plist carries, if any. */
function plistSecret(plist: string): string | undefined {
  const m = /<string>--secret<\/string>\s*<string>([^<]*)<\/string>/.exec(plist);
  return m ? unxml(m[1]!) : undefined;
}

function readLogTail(deps: HierarchyDeps, secret: string | undefined, lines = 10): string {
  try {
    const raw = readFileSync(path.join(deps.boardDir, 'webhook-forward.log'), 'utf-8');
    const tail = raw.trimEnd().split('\n').slice(-lines).join('\n');
    return redactSecrets(redactWebhookSecrets(deps, tail), [secret]);
  } catch {
    return '';
  }
}

/** `up-to-date`, `outdated` (needs a rewrite) or `unknown` (the expected shape cannot be built). */
function agentFileShape(
  deps: HierarchyDeps,
  label: string,
  port: number,
  secret: string,
): 'up-to-date' | 'outdated' {
  let installed: string;
  try {
    installed = readFileSync(forwarderPlistPath(deps, label), 'utf-8');
  } catch {
    return 'outdated';
  }
  try {
    const args = forwarderArgs(resolveRepo(deps), port, secret);
    args[0] = resolveRealGh(deps);
    const expected = renderPlist(
      args,
      path.join(deps.boardDir, 'webhook-forward.log'),
      agentPath(deps),
      label,
    );
    return expected === installed ? 'up-to-date' : 'outdated';
  } catch {
    // The expected shape cannot be built (no repository, no real gh): a kickstart is the best we can do.
    return 'up-to-date';
  }
}

/** The repair for the recorded feed of `deps.boardDir`, or one that is never eligible. */
export function makeWebhookRepair(
  deps: HierarchyDeps,
  platform: NodeJS.Platform = process.platform,
): WebhookRepair {
  const feedAgent = (): string | undefined => {
    const f = readState(deps.boardDir)?.feed;
    return f?.kind === 'gh-forward' ? f.agent : undefined;
  };
  /**
   * This board's own agent plist, when the record lost it (feed `none` or no `agent`). A record
   * with a pid names a forwarder that something else supervises.
   */
  const adoptableAgent = (): string | undefined => {
    const f = readState(deps.boardDir)?.feed;
    if (f?.kind === 'tunnel') return undefined;
    if (f?.kind === 'gh-forward' && (f.agent || f.pid !== undefined)) return undefined;
    const label = forwarderLabel(deps);
    return existsSync(forwarderPlistPath(deps, label)) ? label : undefined;
  };
  /** `gh` prints its usage text after a 422, so that one is read over a longer tail. */
  const failingLog = (): boolean =>
    forwarderLogFailing(deps) || /websocket: close 1006/.test(readLogTail(deps, undefined, 5));
  return {
    eligible: (h) => {
      if (platform !== 'darwin') return false;
      const adopt = !feedAgent() ? adoptableAgent() : undefined;
      if (!feedAgent() && !adopt) return false;
      if (
        h.class === 'healthy' ||
        h.class === 'unverified' ||
        !h.signals.receiver ||
        h.signals.port === false
      )
        return false;
      if (adopt) {
        if (h.signals.feed === 'tunnel') return false;
        return failingLog() || h.signals.forwarder === 'dead';
      }
      if (h.signals.feed !== 'gh-forward') return false;
      const silent = h.reasons.some((r) => r.startsWith('no event for'));
      return h.signals.forwarder === 'dead' || silent || h.signals.forwarderFailing === true;
    },
    run: () => {
      const at = deps.now().toISOString();
      const adopt = !feedAgent() ? adoptableAgent() : undefined;
      const label = feedAgent() ?? adopt ?? forwarderLabel(deps);
      const port = readState(deps.boardDir)?.port;
      if (!port) {
        return {
          at,
          action: 'blocked',
          ok: false,
          detail: 'no receiver port is recorded, so the forwarder cannot be pointed anywhere',
        };
      }
      // Only the supervised gh-forward feed is repaired, so the secret file wins (AISDLC-1705).
      const { secret, refusal } = resolveWebhookSecret(deps, 'gh-forward');
      if (refusal) return { at, action: 'blocked', ok: false, detail: refusal };
      const redact = (t: string): string => redactWebhookSecrets(deps, redactSecrets(t, [secret]));
      let hooks: Pick<RepairAttempt, 'removedHooks' | 'hookNote'> = {};
      let hookDetail = '';
      // Ping and delete only in the 422 loop: a quiet repository may have a live forwarder elsewhere.
      const cleanHooks = (): void => {
        if (!forwarderLogFailing(deps)) {
          hooks = {
            hookNote: 'the forwarder log does not show the 422 loop, so no hook was checked',
          };
          return;
        }
        const { removed, reasons } = deleteStaleCliHooks(deps);
        const why = redact(reasons.join('; '));
        hooks =
          removed > 0
            ? { removedHooks: removed }
            : { hookNote: why || 'no cli hook on the forwarder url was found' };
        hookDetail = why ? `; hook cleanup: ${why}` : '';
      };
      const removedText = (): string =>
        hooks.removedHooks ? ` after removing ${hooks.removedHooks} stale cli hook(s)` : '';
      try {
        const installed = (() => {
          try {
            return readFileSync(forwarderPlistPath(deps, label), 'utf-8');
          } catch {
            return undefined;
          }
        })();
        const effective = secret ?? (installed ? plistSecret(installed) : undefined);
        const shape =
          effective && label === forwarderLabel(deps)
            ? agentFileShape(deps, label, port, effective)
            : 'outdated';
        if (shape === 'outdated') {
          if (!secret) {
            return {
              at,
              action: 'blocked',
              ok: false,
              detail:
                'the agent file is out of date and there is no webhook secret, so it cannot be rewritten',
            };
          }
          cleanHooks();
          installForwarder(deps, secret, port, platform, { cleanHooks: false });
          if (adopt) recordFeed(deps.boardDir, { kind: 'gh-forward', agent: label });
          return {
            at,
            action: 'reinstall',
            ok: true,
            detail: redact(`rewrote and reloaded ${label}${removedText()}${hookDetail}`),
            ...hooks,
          };
        }
        // A job that launchd started late only needs its label back; a restart would drop events.
        if (
          adopt &&
          readState(deps.boardDir)?.feed?.kind === 'gh-forward' &&
          forwarderAgentAlive(deps, label) &&
          !forwarderLogFailing(deps)
        ) {
          recordFeed(deps.boardDir, { kind: 'gh-forward', agent: label });
          return { at, action: 'adopt', ok: true, detail: `recorded the running agent ${label}` };
        }
        // A dropped websocket leaves its `cli` hook behind; a restart into it fails with HTTP 422.
        cleanHooks();
        const r = deps.run('launchctl', ['kickstart', '-k', agentDomain(label)], {
          cwd: deps.cwd,
        });
        const ok = r?.status === 0;
        if (ok && adopt) recordFeed(deps.boardDir, { kind: 'gh-forward', agent: label });
        return {
          at,
          action: 'kickstart',
          ok,
          detail: redact(
            (ok
              ? `kickstart -k ${label}${removedText()}`
              : `kickstart -k ${label} failed${removedText()}: ${describeFailure(r)}`) + hookDetail,
          ),
          ...hooks,
        };
      } catch (e) {
        if (adopt && e instanceof ForwarderPersistError && e.agent) {
          recordFeed(deps.boardDir, { kind: 'gh-forward', agent: e.agent });
        }
        return {
          at,
          action: 'reinstall',
          ok: false,
          detail: redact(
            `${(e as Error).message.split('\n')[0] ?? 'repair failed'}${removedText()}${hookDetail}`,
          ),
          ...hooks,
        };
      }
    },
    logTail: () => readLogTail(deps, undefined),
  };
}
