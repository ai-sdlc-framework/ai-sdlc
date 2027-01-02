/**
 * Codex reviewer for reviewer replay (RFC-0074 OQ-4, AISDLC-1922).
 *
 * Each review is one `codex exec` in the throwaway clone. The session loads no
 * user config (so no MCP server and no user hooks), no rules, plugins or apps,
 * and runs under a permission profile that grants read access to the clone and
 * the minimal system paths only: no write, no network, and `.git` denied, so
 * the later fix commits in the clone's history cannot be read.
 *
 * `--sandbox` is deliberately NOT passed: it overrides the permission profile
 * and opens the whole disk to reads. Because an ignored profile would fall back
 * to that wider mode, the confinement is probed (free, no model call) before a
 * run, and a missing flag, feature or denial refuses the run.
 *
 * @module usage/replay-codex
 */

import { execFile } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { now as clockNow } from '../clock.js';
import { tryParseJson } from '../runtime/spawners/copilot-harness.js';
import type { ProcessSpawner } from '../runtime/shell-claude-p-spawner.js';
import type { ReviewerType, SpawnOpts, SubagentResult, SubagentSpawner } from '../types.js';
import { hasFlag, sandboxEnvFrom, trackedSpawner } from './replay-sandbox.js';

const PROFILE = 'ai-sdlc-replay';

/** Features switched off for the session; each must exist in `codex features list`. */
export const CODEX_DISABLED_FEATURES: readonly string[] = [
  'hooks',
  'plugins',
  'remote_plugin',
  'apps',
  'multi_agent',
  'browser_use',
  'computer_use',
  'image_generation',
  'shell_snapshot',
  'skill_mcp_dependency_install',
  'memories',
];

/** Flags `codex exec --help` must define, or the replay refuses to run. */
export const CODEX_REQUIRED_FLAGS: readonly string[] = [
  '--json',
  '--ephemeral',
  '--ignore-user-config',
  '--ignore-rules',
  '--strict-config',
  '--skip-git-repo-check',
  '--color',
  '--config',
  '--disable',
  '--model',
  '--cd',
];

/** The read-only permission profile; `codexDir` lets Codex run its own sandbox helper. */
export function codexProfileConfig(codexDir: string): string {
  return (
    `permissions.${PROFILE}.filesystem={":minimal"="read",${JSON.stringify(codexDir)}="read",` +
    `":workspace_roots"={"."="read",".git"="deny"}}`
  );
}

export function codexExecArgs(model: string, cwd: string, codexDir: string): string[] {
  const config = [
    'approval_policy="never"',
    'project_doc_max_bytes=0',
    'web_search="disabled"',
    'shell_environment_policy.inherit="core"',
    `default_permissions="${PROFILE}"`,
    codexProfileConfig(codexDir),
  ];
  return [
    'exec',
    '--json',
    '--ephemeral',
    '--ignore-user-config',
    '--ignore-rules',
    '--strict-config',
    '--skip-git-repo-check',
    '--color',
    'never',
    '--cd',
    cwd,
    '--model',
    model,
    ...CODEX_DISABLED_FEATURES.flatMap((f) => ['--disable', f]),
    ...config.flatMap((c) => ['--config', c]),
    // The prompt is read from stdin.
    '-',
  ];
}

/**
 * Environment for the Codex process: the replay scrub (no variable that names
 * the repository), no Claude or Anthropic variables, no Codex session
 * variables, and no relative PATH entry (it would resolve inside the clone).
 */
export function codexEnvFrom(
  env: NodeJS.ProcessEnv,
  operatorRepo?: string,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(sandboxEnvFrom(env, operatorRepo))) {
    if (name.startsWith('CLAUDE') || name.startsWith('ANTHROPIC_')) continue;
    if (name.startsWith('CODEX_') && name !== 'CODEX_HOME' && name !== 'CODEX_API_KEY') continue;
    out[name] =
      name === 'PATH' ? value?.split(delimiter).filter(isAbsolute).join(delimiter) : value;
  }
  return out;
}

/** Absolute, symlink-resolved path of `codex` on the PATH. */
export function findCodex(path: string | undefined): string | undefined {
  for (const dir of (path ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const candidate = join(dir, 'codex');
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return realpathSync(candidate);
    } catch {
      // not in this directory
    }
  }
  return undefined;
}

/** Why the installed Codex cannot run the replay, or undefined when it can. */
export function checkCodexSupport(help: string, features: string): string | undefined {
  const listed = new Set(features.split('\n').map((l) => l.trim().split(/\s+/)[0]));
  const missing = [
    ...CODEX_REQUIRED_FLAGS.filter((f) => !hasFlag(help, f)),
    ...CODEX_DISABLED_FEATURES.filter((f) => !listed.has(f)).map((f) => `--disable ${f}`),
  ];
  if (missing.length === 0) return undefined;
  return (
    `Refusing to replay: the installed codex CLI does not support what this command requires ` +
    `(${missing.join(', ')}). The replay is never run in a weaker mode. Update codex and retry.`
  );
}

type Env = Record<string, string | undefined>;

function exec(bin: string, args: string[], env: Env): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((done) => {
    execFile(bin, args, { env, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) =>
      done({ ok: !err, stdout: String(stdout) }),
    );
  });
}

/**
 * Run real commands under the profile and require that the clone can be read,
 * while its `.git`, the operator repository and the Codex credentials cannot,
 * and nothing can be written. Returns the failure, or undefined.
 */
export async function probeCodexConfinement(
  bin: string,
  env: Env,
  operatorRepo: string,
): Promise<string | undefined> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ai-sdlc-codex-probe-')));
  try {
    const ws = join(dir, 'ws');
    mkdirSync(join(ws, '.git'), { recursive: true });
    writeFileSync(join(ws, 'inside'), 'inside\n');
    writeFileSync(join(ws, '.git', 'canary'), 'history\n');
    const run = async (...command: string[]): Promise<boolean> =>
      (
        await exec(
          bin,
          [
            'sandbox',
            '--cd',
            ws,
            '--config',
            codexProfileConfig(dirname(bin)),
            '--permission-profile',
            PROFILE,
            '--',
            ...command,
          ],
          env,
        )
      ).ok;

    const gitEntry = join(operatorRepo, '.git');
    const repoFile =
      existsSync(gitEntry) && statSync(gitEntry).isDirectory() ? join(gitEntry, 'HEAD') : gitEntry;
    const home = env.CODEX_HOME || join(env.HOME || homedir(), '.codex');
    const secrets = [repoFile, join(home, 'auth.json')].filter((f) => existsSync(f));

    if (!(await run('/bin/cat', join(ws, 'inside')))) return 'a file in the clone cannot be read';
    if (await run('/bin/cat', join(ws, '.git', 'canary'))) return "the clone's .git can be read";
    for (const f of secrets) {
      if (await run('/bin/cat', resolve(f))) return `${f} can be read`;
    }
    if (await run('/usr/bin/touch', join(ws, 'written'))) return 'the clone can be written';
    return undefined;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The reviewer role's instructions from the operator's CURRENT checkout (never
 * from the replayed commit), without frontmatter.
 */
export function codexInstructionsFor(type: ReviewerType, repoRoot: string): string | undefined {
  for (const plugin of ['codex-plugin', 'ai-sdlc-plugin']) {
    const file = join(repoRoot, plugin, 'agents', `${type}.md`);
    if (existsSync(file)) {
      return readFileSync(file, 'utf8')
        .replace(/^---\n[\s\S]*?\n---\n/, '')
        .trim();
    }
  }
  return undefined;
}

const TOOL_NOTE =
  'Tools in this session: you read files with shell commands in a read-only sandbox. Reading ' +
  'files under the current directory that way is allowed. Never execute code from the ' +
  'repository.';

export interface CodexReviewer {
  bin: string;
  env: Env;
  instructions: string;
}

/** Every check that must pass before the first Codex review of a run. */
export async function prepareCodexReviewer(opts: {
  repoRoot: string;
  type: ReviewerType;
  env?: NodeJS.ProcessEnv;
}): Promise<CodexReviewer | string> {
  const env = codexEnvFrom(opts.env ?? process.env, opts.repoRoot);
  const bin = findCodex(env.PATH);
  if (!bin) return 'Refusing to replay: no codex executable is on the PATH.';
  const help = await exec(bin, ['exec', '--help'], env);
  const features = await exec(bin, ['features', 'list'], env);
  const unsupported = checkCodexSupport(
    help.ok ? help.stdout : '',
    features.ok ? features.stdout : '',
  );
  if (unsupported) return unsupported;
  const leak = await probeCodexConfinement(bin, env, opts.repoRoot);
  if (leak) {
    return (
      `Refusing to replay: the Codex sandbox does not confine the session (${leak}). ` +
      'The replay is never run in a weaker mode.'
    );
  }
  const instructions = codexInstructionsFor(opts.type, opts.repoRoot);
  if (!instructions) {
    return `Refusing to replay: no ${opts.type} instructions under codex-plugin/agents or ai-sdlc-plugin/agents.`;
  }
  return { bin, env, instructions };
}

function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

/**
 * The last agent message and the token counts of a `codex exec --json` stream.
 * The usage is re-shaped to the envelope the replay already reads; Codex counts
 * cached and cache-write tokens inside `input_tokens`, so they are separated.
 */
export function parseCodexEvents(stdout: string): { message: string; output: string } {
  let message = '';
  let usage: { input: number; output: number; read: number; write: number } | undefined;
  for (const line of stdout.split('\n')) {
    const event = tryParseJson(line) as
      | {
          type?: unknown;
          item?: { type?: unknown; text?: unknown };
          usage?: Record<string, unknown>;
        }
      | undefined;
    if (event?.type === 'item.completed' && event.item?.type === 'agent_message') {
      if (typeof event.item.text === 'string') message = event.item.text;
    } else if (event?.type === 'turn.completed' && event.usage) {
      const u = event.usage;
      const read = count(u.cached_input_tokens);
      const write = count(u.cache_write_input_tokens);
      usage ??= { input: 0, output: 0, read: 0, write: 0 };
      usage.input += Math.max(0, count(u.input_tokens) - read - write);
      usage.output += count(u.output_tokens);
      usage.read += read;
      usage.write += write;
    }
  }
  const output = usage
    ? JSON.stringify({
        usage: {
          input_tokens: usage.input,
          output_tokens: usage.output,
          cache_read_input_tokens: usage.read,
          cache_creation_input_tokens: usage.write,
        },
      })
    : '';
  return { message, output };
}

export class CodexExecSpawner implements SubagentSpawner {
  private readonly spawnProcess: ProcessSpawner;

  constructor(
    private readonly reviewer: CodexReviewer,
    private readonly model: string,
    inner?: ProcessSpawner,
  ) {
    this.spawnProcess = trackedSpawner(inner, { environment: () => reviewer.env });
  }

  spawn(opts: SpawnOpts): Promise<SubagentResult> {
    const start = clockNow().getTime();
    const cwd = opts.cwd as string;
    const args = codexExecArgs(this.model, cwd, dirname(this.reviewer.bin));
    return new Promise((done, reject) => {
      const child: ChildProcess = this.spawnProcess(this.reviewer.bin, args, { cwd });
      let stdout = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeout ?? 20 * 60_000);
      child.stdout?.on('data', (chunk: Buffer | string) => void (stdout += chunk.toString()));
      child.stderr?.on('data', () => undefined);
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const { message, output } = parseCodexEvents(stdout);
        done({
          type: opts.type,
          output,
          parsed: tryParseJson(message),
          status: code === 0 ? 'success' : 'error',
          durationMs: clockNow().getTime() - start,
        });
      });
      // A process that exits without reading its input must not crash the run.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(`${this.reviewer.instructions}\n\n${TOOL_NOTE}\n\n${opts.prompt}\n`);
    });
  }

  spawnParallel(opts: SpawnOpts[]): Promise<SubagentResult[]> {
    return Promise.all(opts.map((o) => this.spawn(o)));
  }
}
