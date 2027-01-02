#!/usr/bin/env node
/**
 * codex-spawn-agent-bridge.mjs — canonical CODEX_SPAWN_AGENT_BIN bridge
 * (AISDLC-251).
 *
 * Its user is the staged review (`pipeline-cli/src/review-staged/probe-spawner.ts`),
 * which runs Codex probes through it. It is not a way to run a task: that is the
 * Codex driver, `ai-sdlc-pipeline codex-run` (AISDLC-1924).
 *
 * ## Wire protocol
 *
 * The caller (`CodexProbeSpawner`) spawns this script with no positional args and
 * communicates over stdin/stdout:
 *
 *   1. The adapter writes a single JSON line to stdin:
 *        { agentType, systemPrompt, userPrompt, cwd, timeoutMs }
 *   2. This bridge reads that line, invokes `codex exec` with the correct
 *      role-specific sandbox (see below), captures output, and writes a single JSON line to
 *      stdout:
 *        { output: string, parsed?: unknown }
 *   3. This bridge exits 0 on success; non-zero exits surface stderr as the
 *      caller's error.
 *
 * ## Verified flag set (AISDLC-249/247 smoke test — codex-cli 0.128.0)
 *
 * Use:
 *   - developer: `codex exec -s workspace-write --skip-git-repo-check --color never`
 *   - reviewers: `codex exec -s read-only --skip-git-repo-check --color never`
 *
 * DO NOT use `--quiet` (errors with "unexpected argument" on codex 0.128.0).
 * DO NOT use `--model o4-mini` (HTTP 400 on ChatGPT-account auth).
 *
 * The prompt is written to `codex exec` stdin with `-` as the prompt argument
 * so long system/user prompts are not mangled by shell argument length limits.
 *
 * ## Per-field overrides
 *
 * The request envelope's optional fields are all honoured if present:
 *   - `extraArgs`: optional model/provider flags inserted after the verified
 *     base flags. Only `--model`/`-m`, `--oss`, and `--local-provider` are
 *     forwarded; sandbox/config/cwd overrides are deliberately stripped.
 *
 * ## Usage
 *
 *   export CODEX_SPAWN_AGENT_BIN="$(pwd)/scripts/codex-spawn-agent-bridge.mjs"
 * Run with: node scripts/codex-spawn-agent-bridge.mjs  (reads stdin, writes stdout)
 */

import { spawn } from 'node:child_process';

/** Reads all of stdin and resolves with the complete string. */
function readStdin() {
  return new Promise((resolve, reject) => {
    let buf = '';
    process.stdin.setEncoding('utf-8');
    process.stdin.on('data', (chunk) => {
      buf += chunk;
    });
    process.stdin.on('end', () => resolve(buf));
    process.stdin.on('error', reject);
  });
}

/**
 * Invoke `codex exec` with the verified flag set and return its stdout.
 *
 * @param {string} promptText - Combined prompt (system + user) to pass.
 * @param {string} cwd - Working directory for the codex process.
 * @param {number} timeoutMs - Process kill timeout in milliseconds.
 * @param {string[]} extraArgs - Additional CLI flags (optional overrides).
 * @param {string} agentType - AI-SDLC subagent type being dispatched.
 * @returns {Promise<string>} stdout from codex exec.
 */
function runCodexExec(promptText, cwd, timeoutMs, extraArgs = [], agentType = 'developer') {
  return new Promise((resolve, reject) => {
    // Verified flag set from AISDLC-249/247 smoke testing (codex-cli 0.128.0,
    // ChatGPT-account auth). DO NOT add --quiet or --model o4-mini here.
    //
    // SECURITY (AISDLC-251 codex code-reviewer finding): only allow optional
    // model/provider flags. Rejecting config/profile/cd/add-dir and unknown
    // flags prevents callers from overriding the bridge-selected sandbox.
    // Developers need workspace-write to edit the task worktree; reviewers
    // remain read-only. Callers cannot relax either mode via extraArgs.
    const safeExtraArgs = [];
    for (let i = 0; i < extraArgs.length; i++) {
      const arg = extraArgs[i];
      if (typeof arg !== 'string') continue;
      if (arg === '--oss') {
        safeExtraArgs.push(arg);
        continue;
      }
      if (arg === '-m' || arg === '--model' || arg === '--local-provider') {
        const value = extraArgs[i + 1];
        if (typeof value === 'string') {
          safeExtraArgs.push(arg, value);
          i += 1;
        }
        continue;
      }
      if (arg.startsWith('--model=') || arg.startsWith('--local-provider=')) {
        safeExtraArgs.push(arg);
      }
    }

    const sandboxMode = agentType === 'developer' ? 'workspace-write' : 'read-only';

    const baseArgs = [
      'exec',
      '-s',
      sandboxMode,
      '--skip-git-repo-check',
      '--color',
      'never',
      ...safeExtraArgs,
      '-',
    ];

    let child;
    try {
      child = spawn('codex', baseArgs, {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      reject(new Error(`failed to spawn codex: ${String(err)}`));
      return;
    }

    let stdout = '';
    let stderr = '';
    let settled = false;

    const settle = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      settle(() => reject(new Error(`codex exec timed out after ${timeoutMs}ms`)));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      settle(() => reject(new Error(`codex exec errored: ${String(err)}`)));
    });

    child.on('close', (code) => {
      if (code !== 0) {
        settle(() =>
          reject(new Error(`codex exec exited ${code ?? 'null'}: ${stderr.trim() || 'no stderr'}`)),
        );
        return;
      }
      if (!stdout.trim()) {
        settle(() =>
          reject(
            new Error(
              `codex exec exited 0 with empty stdout for ${agentType}; expected agent output. ` +
                'Check Codex CLI auth, prompt handling, and output mode.',
            ),
          ),
        );
        return;
      }
      settle(() => resolve(stdout));
    });

    // The child may exit without reading stdin; that surfaces via 'close', not as an unhandled EPIPE.
    child.stdin?.on('error', () => {});
    try {
      child.stdin?.end(promptText);
    } catch (err) {
      settle(() => reject(new Error(`failed to write prompt to codex: ${String(err)}`)));
    }
  });
}

/**
 * Best-effort JSON parse. Returns the parsed value or undefined.
 * Tolerates markdown-fenced JSON blocks that Codex agents sometimes emit.
 *
 * @param {string} text
 * @returns {unknown | undefined}
 */
function tryParseJson(text) {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Try to extract JSON from a fenced code block.
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]+?)\s*```/);
    if (fenced && fenced[1]) {
      try {
        return JSON.parse(fenced[1]);
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

async function main() {
  let rawInput;
  try {
    rawInput = await readStdin();
  } catch (err) {
    process.stderr.write(`codex-spawn-agent-bridge: failed to read stdin: ${String(err)}\n`);
    process.exit(1);
  }

  const trimmed = rawInput.trim();
  if (!trimmed) {
    process.stderr.write('codex-spawn-agent-bridge: empty stdin — expected JSON-line request\n');
    process.exit(1);
  }

  /** @type {{ agentType: string, systemPrompt: string, userPrompt: string, cwd: string, timeoutMs: number, extraArgs?: string[] }} */
  let request;
  try {
    request = JSON.parse(trimmed);
  } catch (err) {
    process.stderr.write(`codex-spawn-agent-bridge: stdin is not valid JSON: ${String(err)}\n`);
    process.exit(1);
  }

  const {
    agentType = 'developer',
    systemPrompt = '',
    userPrompt = '',
    cwd = process.cwd(),
    timeoutMs = 1800000,
    extraArgs = [],
  } = request;

  // Compose a single prompt string: system context followed by user prompt.
  // `codex exec -` reads stdin as the user message; we prepend the system
  // prompt as a clearly labelled section so the model has full context.
  const promptText = systemPrompt ? `${systemPrompt}\n\n---\n\n${userPrompt}` : userPrompt;

  let output;
  try {
    output = await runCodexExec(promptText, cwd, timeoutMs, extraArgs, agentType);
  } catch (err) {
    process.stderr.write(`codex-spawn-agent-bridge: ${String(err)}\n`);
    process.exit(1);
  }

  const parsed = tryParseJson(output);

  /** @type {{ output: string, parsed?: unknown }} */
  const response = parsed !== undefined ? { output, parsed } : { output };

  process.stdout.write(JSON.stringify(response) + '\n');
}

main().catch((err) => {
  process.stderr.write(`codex-spawn-agent-bridge: unhandled error: ${String(err)}\n`);
  process.exit(1);
});
