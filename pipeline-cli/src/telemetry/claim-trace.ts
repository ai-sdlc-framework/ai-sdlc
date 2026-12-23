/**
 * The trace id of the task run this process works for (AISDLC-1694). A running session cannot
 * receive a new environment variable, so a fixed executor's commands read the id the claim
 * recorded on the inflight manifest: the claim of this session, else of the task named by the
 * environment or by the worktree of the working directory. `hooks/lib/trace-env.js` is the same
 * rule for the plugin hooks (a test holds them together).
 *
 * @module telemetry/claim-trace
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isTraceId, setTraceEnv, traceIdFromEnv } from '@ai-sdlc/reference/log';

interface Claim {
  taskId?: string;
  workerId?: string;
  traceId?: string;
}

const WORKTREE = /^(.*)[\\/]\.worktrees[\\/]([^\\/]+)/;

function inflightClaims(boardDir: string): Claim[] {
  const dir = path.join(boardDir, 'inflight');
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const claims: Claim[] = [];
  for (const name of names) {
    if (!name.endsWith('.dispatch.json')) continue;
    try {
      claims.push(JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as Claim);
    } catch {
      // moved or torn
    }
  }
  return claims;
}

/** The id recorded on the claim this process belongs to; undefined when there is none. */
export function claimedTraceId(env: NodeJS.ProcessEnv, cwd: string): string | undefined {
  const wt = WORKTREE.exec(cwd);
  const root = wt?.[1] ?? env.CLAUDE_PROJECT_DIR ?? cwd;
  const claims = inflightClaims(
    env.AI_SDLC_DISPATCH_BOARD_DIR ?? path.join(root, '.ai-sdlc', 'dispatch'),
  );
  const session = env.AI_SDLC_HIERARCHY_SESSION;
  const task = (env.AI_SDLC_ACTIVE_TASK_ID || env.AI_SDLC_EXECUTOR_TASK || wt?.[2])?.toLowerCase();
  const claim =
    claims.find((c) => session !== undefined && c.workerId === session) ??
    claims.find((c) => task !== undefined && c.taskId?.toLowerCase() === task);
  return isTraceId(claim?.traceId) ? claim.traceId : undefined;
}

/** Export the run's id into `env`: the claim's record wins over an inherited value. */
export function applyClaimTrace(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): void {
  const id = claimedTraceId(env, cwd) ?? traceIdFromEnv(env);
  if (id) setTraceEnv(env, id);
}
