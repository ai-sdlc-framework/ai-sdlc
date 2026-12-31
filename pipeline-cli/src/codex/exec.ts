/**
 * One `codex exec` per agent (RFC-0074 OQ-2, AISDLC-1920): each agent gets its
 * own process, sandbox, model and session file.
 *
 * @module codex/exec
 */

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Run a child with `input` on stdin; `code` is null when it was killed or never started. */
export function runProcess(
  command: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; input?: string; timeoutMs: number },
): Promise<ProcessResult> {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd: opts.cwd, env: opts.env });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs);
    const finish = (code: number | null): void => {
      clearTimeout(timer);
      done({ code, stdout, stderr });
    };
    child.stdout.on('data', (d) => (stdout += String(d)));
    child.stderr.on('data', (d) => (stderr += String(d)));
    child.on('error', (err) => {
      stderr += err.message;
      finish(null);
    });
    child.on('close', finish);
    child.stdin.on('error', () => {});
    child.stdin.end(opts.input ?? '');
  });
}

/** Features that reach outside the sandbox; off for every agent. */
const DISABLED_FEATURES = [
  'apps',
  'browser_use',
  'computer_use',
  'image_generation',
  'multi_agent',
  'multi_agent_v2',
];

export interface CodexArgs {
  /** `developer` may write in `cwd`; every other role is read-only. */
  role: string;
  model: string;
  cwd: string;
  schemaFile: string;
  outFile: string;
  /** MCP servers of the user's config, switched off for the developer. */
  mcpServers?: readonly string[];
}

/** The argument list of one agent. No bypass flag is ever part of it. */
export function codexExecArgs(a: CodexArgs): string[] {
  const writes = a.role === 'developer';
  const config = [
    'approval_policy="never"',
    'model_provider="openai"',
    'forced_login_method="chatgpt"',
    'web_search="disabled"',
    ...(writes
      ? [
          'sandbox_workspace_write.network_access=false',
          'sandbox_workspace_write.writable_roots=[]',
          'sandbox_workspace_write.exclude_slash_tmp=true',
          'sandbox_workspace_write.exclude_tmpdir_env_var=true',
          ...(a.mcpServers ?? []).map((n) => `mcp_servers.${n}.enabled=false`),
        ]
      : []),
  ];
  // A reviewer loads no user configuration and no plugin, so it has no MCP tool at all.
  const disabled = writes ? DISABLED_FEATURES : [...DISABLED_FEATURES, 'plugins'];
  return [
    'exec',
    '--json',
    '--color',
    'never',
    '-s',
    writes ? 'workspace-write' : 'read-only',
    '-m',
    a.model,
    '-C',
    a.cwd,
    ...(writes ? [] : ['--ignore-user-config', '--ignore-rules']),
    ...disabled.flatMap((f) => ['--disable', f]),
    ...config.flatMap((c) => ['-c', c]),
    '--output-schema',
    a.schemaFile,
    '-o',
    a.outFile,
    '-',
  ];
}

const BARE_KEY = /^[A-Za-z0-9_-]+$/;

/** The first key of `text`, unquoted; null when an escape hides what it says. */
function firstKey(text: string): string | null {
  const quote = text[0];
  if (quote !== '"' && quote !== "'") return text.split(/[.\s=\]]/, 1)[0]!;
  const end = text.indexOf(quote, 1);
  const key = text.slice(1, end < 0 ? undefined : end);
  return quote === '"' && key.includes('\\') ? null : key;
}

/**
 * Names of the MCP servers of the user's Codex config. The package has no TOML
 * parser, so only `[mcp_servers.<bare name>]` tables and their subtables are
 * recognised. Any other form of an `mcp_servers` entry throws: a server that
 * cannot be named cannot be switched off.
 */
export function userMcpServers(codexHome: string): string[] {
  let text: string;
  try {
    text = readFileSync(join(codexHome, 'config.toml'), 'utf-8');
  } catch {
    return [];
  }
  const names = new Set<string>();
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const header = line.startsWith('[');
    const key = firstKey(header ? line.replace(/^\[+\s*/, '') : line);
    if (key !== null && key !== 'mcp_servers') continue;
    // Recognised: `[mcp_servers.name]` or `[mcp_servers.name.sub]`, then at most a comment.
    const close = line.indexOf(']');
    const parts = line
      .slice(1, close)
      .split('.')
      .map((p) => p.trim());
    const rest = line.slice(close + 1).trim();
    const known =
      header &&
      close > 0 &&
      (rest === '' || rest.startsWith('#')) &&
      parts[0] === 'mcp_servers' &&
      BARE_KEY.test(parts[1] ?? '');
    if (!known) {
      throw new Error(
        `line ${index + 1} of the Codex config.toml holds an mcp_servers entry this run cannot ` +
          'switch off. Write each server as a [mcp_servers.<name>] table with a name of letters, ' +
          'digits, `_` or `-`.',
      );
    }
    names.add(parts[1]!);
  }
  return [...names];
}

/** Every model the session file of `threadId` records for its turns. */
export function sessionModels(codexHome: string, threadId: string): string[] {
  if (!/^[0-9a-f-]+$/i.test(threadId)) return [];
  let files: string[];
  try {
    files = readdirSync(join(codexHome, 'sessions'), { recursive: true, encoding: 'utf-8' });
  } catch {
    return [];
  }
  const models: string[] = [];
  for (const file of files.filter((f) => f.endsWith(`-${threadId}.jsonl`))) {
    for (const line of readFileSync(join(codexHome, 'sessions', file), 'utf-8').split('\n')) {
      try {
        const entry = JSON.parse(line) as { type?: unknown; payload?: { model?: unknown } };
        if (entry.type === 'turn_context') models.push(String(entry.payload?.model));
      } catch {
        // not a JSON line
      }
    }
  }
  return models;
}

function threadIdOf(events: string): string | null {
  for (const line of events.split('\n')) {
    try {
      const event = JSON.parse(line) as { type?: unknown; thread_id?: unknown };
      if (event.type === 'thread.started' && typeof event.thread_id === 'string') {
        return event.thread_id;
      }
    } catch {
      // not a JSON line
    }
  }
  return null;
}

export type CodexAgentResult =
  | { ok: true; message: string; threadId: string }
  /** `wrongModel` stops the whole run; other failures are the agent's own. */
  | { ok: false; reason: string; wrongModel?: boolean };

export interface CodexAgentRun extends Omit<CodexArgs, 'schemaFile' | 'outFile' | 'mcpServers'> {
  prompt: string;
  schema: object;
  /** Names the files of this run in `runDir`. */
  label: string;
  runDir: string;
  codexHome: string;
  codexBin: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}

/** Start one agent and check the model of its session file. */
export async function runCodexAgent(run: CodexAgentRun): Promise<CodexAgentResult> {
  mkdirSync(run.runDir, { recursive: true });
  const schemaFile = join(run.runDir, `${run.label}.schema.json`);
  const outFile = join(run.runDir, `${run.label}.last.txt`);
  writeFileSync(schemaFile, JSON.stringify(run.schema));
  rmSync(outFile, { force: true });
  const writes = run.role === 'developer';
  const args = codexExecArgs({
    ...run,
    schemaFile,
    outFile,
    mcpServers: writes ? userMcpServers(run.codexHome) : [],
  });
  // /tmp and TMPDIR are closed to the developer, so it gets a folder in its worktree.
  const tmp = writes ? mkdtempSync(join(run.cwd, '.codex-tmp-')) : null;
  let res: ProcessResult;
  try {
    // git ignores the folder, its own ignore file included.
    if (tmp) writeFileSync(join(tmp, '.gitignore'), '*\n');
    res = await runProcess(run.codexBin, args, {
      cwd: run.cwd,
      env: {
        ...run.env,
        AI_SDLC_ROLE: run.role,
        ...(tmp ? { TMPDIR: tmp, TMP: tmp, TEMP: tmp } : {}),
      },
      input: run.prompt,
      timeoutMs: run.timeoutMs,
    });
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
  const threadId = threadIdOf(res.stdout);
  if (threadId) {
    const models = sessionModels(run.codexHome, threadId);
    const other = models.find((m) => m !== run.model);
    if (models.length === 0 || other !== undefined) {
      return {
        ok: false,
        wrongModel: true,
        reason:
          other === undefined
            ? `the session file of the ${run.role} (${threadId}) records no model; expected ${run.model}`
            : `the session file of the ${run.role} (${threadId}) names model ${other}, not ${run.model}`,
      };
    }
  }
  if (res.code !== 0 || !threadId) {
    const tail = `${res.stderr}\n${res.stdout}`.trim().split('\n').slice(-8).join('\n');
    return { ok: false, reason: `codex exec for the ${run.role} failed (${res.code}): ${tail}` };
  }
  try {
    return { ok: true, message: readFileSync(outFile, 'utf-8'), threadId };
  } catch {
    return { ok: false, reason: `codex exec for the ${run.role} wrote no final message` };
  }
}
