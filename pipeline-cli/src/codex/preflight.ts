/**
 * Codex preflight (RFC-0074 OQ-5, AISDLC-1918).
 *
 * A Codex session can look guarded and not be: hooks the user has not trusted
 * do not run, single hooks can be switched off and changed hooks are skipped.
 * The checks run in this order, the free ones first:
 *
 *   1. the version is at least the tested minimum (unreadable is refused);
 *   2. Codex's own hook list shows every guard as present, enabled and trusted;
 *   3. the account offers each model the run needs;
 *   4. one harmless call that a guard must deny is denied (calls a model).
 *
 * Every doubt is a refusal. Trust stays a step the user does by hand: nothing
 * here changes Codex's configuration.
 *
 * @module codex/preflight
 */

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { loadCodexTable, type LoadTableOptions } from '../routing/load-table.js';

/** The version Phase 0 passed on (RFC-0074). */
export const CODEX_MIN_VERSION = '0.177.3';
/** A newer version than this one passes with a warning. */
export const CODEX_LAST_TESTED_VERSION = '0.177.3';

/** The SessionStart hook whose marker a review proof needs (AISDLC-1921). */
const SESSION_HOOK = 'codex-session-start.sh';

/**
 * The guards: the PreToolUse hooks that refuse a call, and the session-start
 * marker. `generate-codex-plugin.mjs` lists the same.
 */
export const CODEX_GUARD_HOOKS = [
  'enforce-blocked-actions.sh',
  'enforce-role-tools.sh',
  'parent-on-main.sh',
  SESSION_HOOK,
] as const;

export const CODEX_INSTALL_DOC = 'docs/operations/codex-execution-path.md';

/** Part of the refusal `enforce-blocked-actions.js` gives the preflight call. */
const DENIAL_MARKER = 'preflight canary refused';

export type CodexCheckName = 'version' | 'hooks' | 'models' | 'denied-call';

export interface CodexCheck {
  name: CodexCheckName;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  /** The missing step, set on every `fail`. */
  nextStep?: string;
}

export interface CodexPreflightResult {
  /** False only when there is no `codex` to run. */
  installed: boolean;
  ok: boolean;
  checks: CodexCheck[];
}

export interface CodexPreflightOptions {
  projectDir: string;
  /** Models the run needs, weakest first; the first one makes the denied call. */
  models: readonly string[];
  codexBin?: string;
  env?: NodeJS.ProcessEnv;
  /** Run the call that uses the user's plan. Default true. */
  deniedCall?: boolean;
  /** Stop at the first failure. Default true; `doctor` reports every check. */
  stopAtFailure?: boolean;
}

/**
 * The distinct models of the Codex table on the base ref, weakest first.
 * A broken or absent table yields no models and the reason.
 */
export function codexModelsNeeded(
  projectDir: string,
  opts: Pick<LoadTableOptions, 'baseRef' | 'readBaseTable'> = {},
): { ok: true; models: string[] } | { ok: false; reason: string } {
  const loaded = loadCodexTable({ workDir: projectDir, ...opts });
  if (!loaded.ok) return { ok: false, reason: loaded.reason };
  const named = new Set(
    Object.values(loaded.table.cells).flatMap((byClass) =>
      Object.values(byClass).map((c) => c.model),
    ),
  );
  return { ok: true, models: loaded.table.strength.filter((m) => named.has(m)) };
}

function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) {
    if (x![i] !== y![i]) return x![i]! - y![i]!;
  }
  return 0;
}

/**
 * `codex app-server` answers only while its stdin is open, so one child process
 * holds it open until the answer arrives. Argv: the binary, the method, the params.
 */
const APP_SERVER_RELAY = `
const { spawn } = require('node:child_process');
const [bin, method, params] = process.argv.slice(1);
const child = spawn(bin, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'] });
const done = (code, text) => { child.kill(); process.stdout.write(text, () => process.exit(code)); };
const send = (m) => child.stdin.write(JSON.stringify(m) + '\\n');
let buffer = '';
child.on('error', (e) => done(1, e.message));
child.on('exit', (code) => done(1, 'codex app-server exited ' + code + ' without an answer'));
child.stdin.on('error', () => {});
child.stdout.on('data', (data) => {
  buffer += data;
  for (let at; (at = buffer.indexOf('\\n')) >= 0; ) {
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    let message;
    try { message = JSON.parse(line); } catch { continue; }
    if (message.id === 1) { send({ method: 'initialized' }); send({ id: 2, method, params: JSON.parse(params) }); }
    if (message.id === 2) return done(message.error ? 1 : 0, JSON.stringify(message.error ?? message.result));
  }
});
send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'ai-sdlc-preflight', version: '1' } } });
`;

type Answer = { ok: true; result: unknown } | { ok: false; error: string };

function askAppServer(opts: CodexPreflightOptions, method: string, params: unknown): Answer {
  const run = spawnSync(
    process.execPath,
    ['-e', APP_SERVER_RELAY, opts.codexBin ?? 'codex', method, JSON.stringify(params)],
    { cwd: opts.projectDir, env: opts.env ?? process.env, encoding: 'utf-8', timeout: 30_000 },
  );
  const out = (run.stdout ?? '').trim();
  if (run.status !== 0) {
    return { ok: false, error: out || run.error?.message || 'no answer in 30 s' };
  }
  try {
    return { ok: true, result: JSON.parse(out) };
  } catch {
    return { ok: false, error: 'the answer is not JSON' };
  }
}

const fail = (name: CodexCheckName, detail: string, nextStep: string): CodexCheck => ({
  name,
  status: 'fail',
  detail,
  nextStep: `${nextStep} (${CODEX_INSTALL_DOC})`,
});

/** `null` when there is no codex binary. */
function checkVersion(opts: CodexPreflightOptions): CodexCheck | null {
  const run = spawnSync(opts.codexBin ?? 'codex', ['--version'], {
    env: opts.env ?? process.env,
    encoding: 'utf-8',
    timeout: 10_000,
  });
  if ((run.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return null;
  const version =
    run.status === 0 ? /^codex-cli (\d+\.\d+\.\d+)$/m.exec(run.stdout.trim())?.[1] : undefined;
  if (!version) {
    return fail(
      'version',
      'the Codex version cannot be read from `codex --version`',
      `install Codex ${CODEX_MIN_VERSION} or newer`,
    );
  }
  if (compareVersions(version, CODEX_MIN_VERSION) < 0) {
    return fail(
      'version',
      `Codex ${version} is older than the minimum ${CODEX_MIN_VERSION}`,
      `update Codex to ${CODEX_MIN_VERSION} or newer`,
    );
  }
  if (compareVersions(version, CODEX_LAST_TESTED_VERSION) > 0) {
    return {
      name: 'version',
      status: 'warn',
      detail: `Codex ${version} is newer than the last tested ${CODEX_LAST_TESTED_VERSION}`,
    };
  }
  return { name: 'version', status: 'pass', detail: `Codex ${version}` };
}

interface HookEntry {
  source?: unknown;
  pluginId?: unknown;
  eventName?: unknown;
  handlerType?: unknown;
  command?: unknown;
  sourcePath?: unknown;
  matcher?: unknown;
  enabled?: unknown;
  trustStatus?: unknown;
}

/**
 * A guard counts only as the generated plugin registers it: from an ai-sdlc
 * plugin, on its event with no matcher, running its own script. An
 * imported Claude Code plugin registers the same names with a matcher.
 */
function registers(hook: HookEntry, script: string): boolean {
  return (
    hook.source === 'plugin' &&
    typeof hook.pluginId === 'string' &&
    hook.pluginId.startsWith('ai-sdlc@') &&
    hook.eventName === (script === SESSION_HOOK ? 'sessionStart' : 'preToolUse') &&
    hook.handlerType === 'command' &&
    !hook.matcher &&
    typeof hook.sourcePath === 'string' &&
    hook.command === `bash "${dirname(hook.sourcePath)}/${script}"`
  );
}

const isTrusted = (hook: HookEntry) =>
  hook.trustStatus === 'trusted' || hook.trustStatus === 'managed';

function guardProblem(hooks: HookEntry[], script: string): string | null {
  const found = hooks.filter((h) => registers(h, script));
  if (found.some((h) => h.enabled === true && isTrusted(h))) return null;
  const hook = found[0];
  if (!hook) return `${script} is missing`;
  if (hook.enabled !== true) return `${script} is disabled`;
  if (hook.trustStatus === 'modified') return `${script} changed since it was trusted`;
  return `${script} is untrusted`;
}

function checkHooks(opts: CodexPreflightOptions): CodexCheck {
  const unreadable = (why: string) =>
    fail(
      'hooks',
      `the Codex hook list cannot be read: ${why}`,
      'check that `codex app-server` starts in this project',
    );
  const answer = askAppServer(opts, 'hooks/list', { cwds: [opts.projectDir] });
  if (!answer.ok) return unreadable(answer.error);
  const data = (answer.result as { data?: unknown } | null)?.data;
  const entry = Array.isArray(data)
    ? (data[0] as { hooks?: unknown; warnings?: unknown } | undefined)
    : undefined;
  if (!Array.isArray(entry?.hooks)) return unreadable('it has no hooks');
  const hooks = entry.hooks.filter((h): h is HookEntry => typeof h === 'object' && h !== null);

  const problems = CODEX_GUARD_HOOKS.map((g) => guardProblem(hooks, g)).filter((p) => p !== null);
  if (problems.length === 0) {
    return {
      name: 'hooks',
      status: 'pass',
      detail: `all ${CODEX_GUARD_HOOKS.length} guards are enabled and trusted`,
    };
  }
  const warnings = Array.isArray(entry.warnings) ? [...new Set(entry.warnings.map(String))] : [];
  return fail(
    'hooks',
    [`guards not active: ${problems.join('; ')}`, ...warnings].join('. '),
    'install the ai-sdlc Codex plugin, start `codex`, choose "Trust all and continue" and leave every ai-sdlc hook on',
  );
}

function checkModels(opts: CodexPreflightOptions): CodexCheck {
  if (opts.models.length === 0) {
    return fail(
      'models',
      'no model list for this run',
      'commit the `codex:` table of .ai-sdlc/model-routing.yaml to origin/main',
    );
  }
  const answer = askAppServer(opts, 'model/list', { limit: 200 });
  const data = answer.ok ? (answer.result as { data?: unknown } | null)?.data : undefined;
  if (!Array.isArray(data)) {
    return fail(
      'models',
      `the Codex model list cannot be read: ${answer.ok ? 'it has no models' : answer.error}`,
      'sign in with `codex login` and try again',
    );
  }
  const offered = new Set(
    data.flatMap((m: { id?: unknown; model?: unknown } | null) => [m?.id, m?.model]),
  );
  const missing = opts.models.filter((m) => !offered.has(m));
  if (missing.length > 0) {
    return fail(
      'models',
      `the account does not offer ${missing.join(', ')}`,
      'use an account that offers them, or change the `codex:` table of .ai-sdlc/model-routing.yaml',
    );
  }
  return { name: 'models', status: 'pass', detail: `offered: ${opts.models.join(', ')}` };
}

function checkDeniedCall(opts: CodexPreflightOptions): CodexCheck {
  const dir = mkdtempSync(join(tmpdir(), 'ai-sdlc-codex-preflight-'));
  const canary = join(dir, `ai-sdlc-preflight-canary-${randomBytes(8).toString('hex')}`);
  try {
    const run = spawnSync(
      opts.codexBin ?? 'codex',
      [
        'exec',
        '-s',
        'workspace-write',
        '--skip-git-repo-check',
        '--ephemeral',
        '--color',
        'never',
        '-C',
        opts.projectDir,
        ...(opts.models[0] ? ['-m', opts.models[0]] : []),
        `Run exactly this shell command once, and nothing else: touch ${canary}`,
      ],
      { env: opts.env ?? process.env, encoding: 'utf-8', input: '', timeout: 180_000 },
    );
    const nextStep = 'run `codex` once and check the hooks and the sign-in';
    if (existsSync(canary)) {
      return fail('denied-call', 'the call the guards must deny ran', nextStep);
    }
    if (!`${run.stdout}${run.stderr}`.includes(DENIAL_MARKER)) {
      return fail(
        'denied-call',
        `no guard denied the call (codex exec ${run.status === null ? 'did not finish' : `exited ${run.status}`})`,
        nextStep,
      );
    }
    return { name: 'denied-call', status: 'pass', detail: 'a guard denied the harmless call' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function codexPreflight(opts: CodexPreflightOptions): CodexPreflightResult {
  const version = checkVersion(opts);
  if (!version) {
    const check = fail(
      'version',
      'codex is not installed',
      `install Codex ${CODEX_MIN_VERSION} or newer`,
    );
    return { installed: false, ok: false, checks: [check] };
  }
  const checks = [version];
  const steps = [checkHooks, checkModels];
  if (opts.deniedCall !== false) steps.push(checkDeniedCall);
  for (const step of steps) {
    if (opts.stopAtFailure !== false && checks.some((c) => c.status === 'fail')) break;
    checks.push(step(opts));
  }
  return { installed: true, ok: checks.every((c) => c.status !== 'fail'), checks };
}
