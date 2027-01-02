/**
 * The CLI that develops a task (RFC-0074 OQ-1): chosen per run, kept until the pull request is
 * open. Order: the launch option (`next-step --cli`), the project default on the base ref,
 * `claude`. The setting is not called `harness`: that name already means the reviewers.
 *
 * @module next-step/developer-cli
 */

import { readFileSync } from 'node:fs';
import { strippedSessionEnv } from '../hierarchy/session-env.js';
import { resolveTargetBranch } from '../steps/02-compute-branch.js';
import { load as yamlLoad } from '../util/yaml.js';
import type { NextStepContext, NextStepState } from './types.js';

export const DEVELOPER_CLIS = ['claude', 'codex'] as const;
export type DeveloperCli = (typeof DEVELOPER_CLIS)[number];

/** Holds the project default as `execute.developerCli`. */
export const DEVELOPER_CLI_CONFIG_PATH = '.ai-sdlc/execute.yaml';

export type DeveloperCliChoice = { ok: true; cli: DeveloperCli } | { ok: false; reason: string };

/** The project default as the base ref has it; the working-tree file is never read. */
async function projectDefault(ctx: NextStepContext): Promise<unknown> {
  const ref = `origin/${resolveTargetBranch(ctx.workDir)}`;
  const shown = await ctx.runner('git', ['show', `${ref}:${DEVELOPER_CLI_CONFIG_PATH}`], {
    cwd: ctx.workDir,
    allowFailure: true,
    env: strippedSessionEnv(),
  });
  if (shown.code !== 0) return undefined;
  const doc = yamlLoad(shown.stdout) as { execute?: { developerCli?: unknown } } | null | undefined;
  return doc?.execute?.developerCli;
}

/**
 * The CLI for a new run; refused when it cannot develop a task. Only the Codex
 * driver (`codexDriver`) carries out instructions in Codex, so only it may start
 * a Codex run.
 */
export async function chooseDeveloperCli(
  ctx: NextStepContext,
  option?: DeveloperCli,
  codexDriver = false,
): Promise<DeveloperCliChoice> {
  const chosen = option ?? (await projectDefault(ctx)) ?? 'claude';
  if (chosen === 'claude') return { ok: true, cli: chosen };
  const where = `\`execute.developerCli\` in ${DEVELOPER_CLI_CONFIG_PATH} on the base branch`;
  if (chosen !== 'codex') {
    return {
      ok: false,
      reason: `unknown developer CLI '${String(chosen)}' in ${where}; use ${DEVELOPER_CLIS.join(' or ')}`,
    };
  }
  if (codexDriver) return { ok: true, cli: chosen };
  return {
    ok: false,
    reason:
      'Codex was chosen to develop this task. Start it with `ai-sdlc-pipeline codex-run --task <id>` ' +
      `(RFC-0074), start this run with \`--cli claude\`, or set ${where} to claude.`,
  };
}

/**
 * Why a call from `option`'s CLI may not continue this run, or null. A call without the option
 * is Claude Code, and so is a run recorded before the state file held the CLI.
 */
export function otherCliRefusal(
  state: Pick<NextStepState, 'taskId' | 'developerCli' | 'result'>,
  option?: DeveloperCli,
): string | null {
  if (state.result?.prUrl) return null;
  const run = state.developerCli ?? 'claude';
  const caller = option ?? 'claude';
  if (run === caller) return null;
  return (
    `${state.taskId}: this run is developed with ${run}, not ${caller}; nothing was written. ` +
    `Use ${run} (\`next-step --cli ${run}\`) until its pull request is open.`
  );
}

/** True when a state file holds a run paused at a `human` node whose worktree still exists. */
export function isPausedRun(statePath: string, exists: (path: string) => boolean): boolean {
  try {
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as NextStepState;
    return state.phase === 'awaiting-human' && exists(state.worktreePath);
  } catch {
    return false;
  }
}

/**
 * `--fresh` discards the state file, so it must not be a way round the refusal. A stopped run
 * whose worktree is gone holds no work and may start again in either CLI.
 */
export function freshRunRefusal(
  statePath: string,
  option: DeveloperCli | undefined,
  exists: (path: string) => boolean,
): string | null {
  let state: NextStepState;
  try {
    state = JSON.parse(readFileSync(statePath, 'utf8')) as NextStepState;
  } catch {
    return null;
  }
  if (state.phase === 'aborted' && !exists(state.worktreePath)) return null;
  return otherCliRefusal(state, option);
}
