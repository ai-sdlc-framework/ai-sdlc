/**
 * Trusted pipeline push (AISDLC-731).
 *
 * The pipeline pushes a task branch from a worktree whose files (`.husky/`,
 * `.git/hooks/`, repo config) an untrusted run may have shaped. A bare `git push`
 * would run those hooks and honour that config with the operator's credentials.
 * Every pipeline push is therefore built by `buildTrustedPush`, the ONE function that
 * decides what the push may inherit from the worktree:
 *
 *  - `-c core.hooksPath=<main checkout>/.husky/_`: hooks come from the main checkout,
 *    never the worktree's `.husky/` or `.git/hooks/`.
 *  - `-c core.sshCommand=<operator value>`, `-c core.fsmonitor=false`,
 *    `-c protocol.ext.allow=never`: scalar keys that execute a program are pinned on the
 *    command line, which outranks every config file.
 *  - `-c credential.helper=` resets the (multi-valued) helper list so a worktree-planted
 *    helper never runs; the operator's GLOBAL helpers are re-added after the reset.
 *    URL-scoped helpers (`credential.<url>.helper`, as written by `gh auth setup-git` for
 *    the GitHub HTTPS origin) are handled the same way (AISDLC-1262): each global key is
 *    reset and re-added under its own key, so it still applies; a URL-scoped helper set
 *    only in local or worktree config is never re-added.
 *    `-c core.askPass=<operator global value or empty>` pins the askpass program likewise.
 *  - `url.*.insteadOf` / `pushInsteadOf` are multi-valued, so they cannot be unset by
 *    `-c`. Instead the raw remote URL is pinned with a rewrite of itself, which wins
 *    git's longest-prefix match; `resolveTrustedPushInputs` verifies the effective push
 *    URL equals the raw one and refuses the push otherwise.
 *
 * Environment handling (AISDLC-1129): `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` and
 * `GIT_PREFIX` are UNSET for the push child (an `undefined` env value drops the key), so a
 * leaked value cannot redirect the push to another repository; the push is addressed by
 * `cwd` (the task worktree) alone.
 *
 * @module runtime/trusted-push
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { now as clockNow } from '../clock.js';
import type { ExecOptions, ExecResult, Runner } from './exec.js';

const SCRUBBED_GIT_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX'] as const;

export interface TrustedPushInputs {
  /** Main checkout (trusted, read-only to a run); its `.husky/_` supplies the hooks. */
  mainCheckout: string;
  /** Raw remote URL (before any rewrite), or null when unknown. */
  remoteUrl?: string | null;
  /** Operator's `core.sshCommand` (global scope), default `ssh`. */
  sshCommand?: string;
  /** Operator's global `credential.helper` values, re-added after the reset. */
  credentialHelpers?: string[];
  /** Operator's global URL-scoped helpers (`credential.<url>.helper`), re-added under the same key. */
  urlCredentialHelpers?: Array<{ key: string; value: string }>;
  /** Operator's global `core.askPass`, default empty. */
  askPass?: string;
}

/**
 * Parse `git config --get-regexp '^credential\..*\.helper$'` output (`<key> <value>` per
 * line) into URL-scoped entries. Plain `credential.helper` never matches that regexp, but is
 * skipped defensively.
 */
export function parseUrlCredentialHelpers(out: string): Array<{ key: string; value: string }> {
  const res: Array<{ key: string; value: string }> = [];
  for (const line of out.split('\n')) {
    const m = /^(credential\..+\.helper)(?:\s+(.*))?$/.exec(line.trim());
    if (m?.[1]) res.push({ key: m[1], value: m[2] ?? '' });
  }
  return res;
}

export interface TrustedPush {
  /** Full git argv: `-c` overrides followed by the push arguments. */
  args: string[];
  /** Env overrides: the scrubbed `GIT_*` keys set to undefined. */
  env: NodeJS.ProcessEnv;
}

function urlHelperOverrides(entries: Array<{ key: string; value: string }>): string[] {
  const keys = [...new Set(entries.map((e) => e.key))];
  return [...keys.map((k) => `${k}=`), ...entries.map((e) => `${e.key}=${e.value}`)];
}

/** Pure builder: the single place the push-time config overrides are listed. */
export function buildTrustedPush(inputs: TrustedPushInputs, pushArgs: string[]): TrustedPush {
  const overrides: string[] = [
    `core.hooksPath=${join(inputs.mainCheckout, '.husky', '_')}`,
    `core.sshCommand=${inputs.sshCommand ?? 'ssh'}`,
    'core.fsmonitor=false',
    'protocol.ext.allow=never',
    'credential.helper=',
    ...(inputs.credentialHelpers ?? []).map((h) => `credential.helper=${h}`),
    ...urlHelperOverrides(inputs.urlCredentialHelpers ?? []),
    `core.askPass=${inputs.askPass ?? ''}`,
  ];
  if (inputs.remoteUrl) {
    overrides.push(
      `url.${inputs.remoteUrl}.insteadOf=${inputs.remoteUrl}`,
      `url.${inputs.remoteUrl}.pushInsteadOf=${inputs.remoteUrl}`,
    );
  }
  const env: NodeJS.ProcessEnv = {};
  for (const k of SCRUBBED_GIT_ENV) env[k] = undefined;
  return { args: [...overrides.flatMap((o) => ['-c', o]), ...pushArgs], env };
}

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
      env: Object.fromEntries(
        Object.entries(process.env).filter(
          ([k]) => !(SCRUBBED_GIT_ENV as readonly string[]).includes(k),
        ),
      ),
    }).trim();
  } catch {
    return null;
  }
}

/**
 * Read the raw remote URL and operator ssh command. Returns `refusal` when the effective
 * push URL still differs from the raw one after the pin (a tie with a planted rewrite).
 */
export function resolveTrustedPushInputs(
  mainCheckout: string,
  worktree: string,
): TrustedPushInputs & { refusal?: string } {
  const raw =
    git(worktree, ['config', '--get', 'remote.origin.pushurl']) ||
    git(worktree, ['config', '--get', 'remote.origin.url']);
  const ssh = git(worktree, ['config', '--global', '--get', 'core.sshCommand']);
  const helpers = git(worktree, ['config', '--global', '--get-all', 'credential.helper']);
  const askPass = git(worktree, ['config', '--global', '--get', 'core.askPass']);
  const urlHelpers = parseUrlCredentialHelpers(
    git(worktree, ['config', '--global', '--get-regexp', '^credential\\..*\\.helper$']) ?? '',
  );
  const inputs: TrustedPushInputs = {
    mainCheckout,
    ...(helpers ? { credentialHelpers: helpers.split('\n').filter(Boolean) } : {}),
    ...(urlHelpers.length ? { urlCredentialHelpers: urlHelpers } : {}),
    ...(askPass ? { askPass } : {}),
    remoteUrl: raw || null,
    ...(ssh ? { sshCommand: ssh } : {}),
  };
  if (!raw) return inputs;
  const probe = buildTrustedPush(inputs, ['remote', 'get-url', '--push', 'origin']);
  const effective = git(worktree, probe.args);
  if (effective !== null && effective !== raw) {
    return {
      ...inputs,
      refusal: `push refused: a url.*.insteadOf rewrite in the worktree git config redirects origin (${raw} -> ${effective})`,
    };
  }
  return inputs;
}

/**
 * The pre-push hook's refusal of a verify-slot wait (AISDLC-1846): no suite ran, so the push
 * says nothing about the change. Any other refusal, a missing slots module included, is not one.
 */
const SLOT_WAIT_REFUSAL_RE =
  /\[patch-coverage\] (verify slot wait (timed out|cannot succeed)|no verify slot within the wait)/;

export function isSlotWaitRefusal(result: ExecResult): boolean {
  return result.code !== 0 && SLOT_WAIT_REFUSAL_RE.test(`${result.stdout}\n${result.stderr}`);
}

/**
 * How a slot-refused push is tried again. `limitMs` bounds the time from the first attempt;
 * `pauseMs` keeps a refusal that returns at once (a stale holder) from spinning. Mutable so
 * tests can stand in for the clock wait.
 */
export const SLOT_PUSH_RETRY = {
  limitMs: 3 * 60 * 60_000,
  pauseMs: 60_000,
  sleep: (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms)),
  now: (): number => clockNow().getTime(),
};

/**
 * Run a pipeline `git push` through the trusted builder. `pushArgs` starts with `push`. A push
 * the hook refused only for a slot wait is tried again here, up to `SLOT_PUSH_RETRY.limitMs`;
 * the returned stderr says so when the limit is reached.
 */
export async function runTrustedPush(
  runner: Runner,
  where: { mainCheckout: string; worktree: string },
  pushArgs: string[],
  opts: ExecOptions = {},
): Promise<ExecResult> {
  const inputs = resolveTrustedPushInputs(where.mainCheckout, where.worktree);
  if (inputs.refusal) return { code: 1, stdout: '', stderr: inputs.refusal };
  const built = buildTrustedPush(inputs, pushArgs);
  const startedAt = SLOT_PUSH_RETRY.now();
  for (;;) {
    const result = await runner('git', built.args, {
      ...opts,
      cwd: where.worktree,
      env: { ...opts.env, ...built.env },
    });
    if (!isSlotWaitRefusal(result)) return result;
    const elapsed = SLOT_PUSH_RETRY.now() - startedAt;
    if (elapsed >= SLOT_PUSH_RETRY.limitMs) {
      const minutes = Math.round(elapsed / 60_000);
      const limit = Math.round(SLOT_PUSH_RETRY.limitMs / 60_000);
      return {
        ...result,
        stderr: `${result.stderr}\n${result.stdout}\npush gave up: no verify slot after ${minutes}m (limit ${limit}m)`,
      };
    }
    await SLOT_PUSH_RETRY.sleep(SLOT_PUSH_RETRY.pauseMs);
  }
}
