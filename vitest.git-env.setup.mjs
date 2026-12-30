/**
 * Vitest per-worker setup: drop inherited git repository variables.
 *
 * Incident 2026-10-30. `git push` from a linked worktree exports GIT_DIR (an
 * absolute path into the SHARED `.git`) and GIT_PREFIX to its hooks; the
 * pre-push patch-coverage gate ran this suite with them set. Every test that
 * shells out to git inside a temp fixture then acted on the real repository:
 * `git init --bare` flipped its core.bare, checkouts moved its HEAD, and one
 * teardown resolved `rev-parse --git-common-dir` to the real `.git` and
 * `rmSync`'d the directory above it, deleting the parent checkout and every
 * worktree. The hook now unsets the variables too; this file is the second
 * layer so no runner, IDE or CI harness can reintroduce the leak.
 *
 * Only repository-location variables are removed. GIT_AUTHOR_*, GIT_EDITOR,
 * GIT_CONFIG_* and friends are left alone because tests rely on them.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// AISDLC-1691: tests never write to the operator's log folder (~/.ai-sdlc/logs). Spawned bins
// inherit the temporary folder. Loaded by every vitest worker, and by each `node --test` gate run
// from a package.json script or scripts/run-gate-tests.mjs. A direct `node --test <file>` does not
// load it: the hook suites import hooks/__test-helpers/isolate-run-record.mjs for that case.
process.env.AI_SDLC_LOG_DIR = join(tmpdir(), 'ai-sdlc-test-logs');
delete process.env.AI_SDLC_LOG_LEVEL;

// AISDLC-1901: tests never write to the operator's run record (~/.ai-sdlc/runs), and a claim made
// by a test never records the session that runs it. One folder per worker: every claim reads the
// whole record, so a shared folder would slow claim tests more with each run.
process.env.AI_SDLC_RUNS_DIR = join(tmpdir(), 'ai-sdlc-test-runs', String(process.pid));
delete process.env.CLAUDE_CODE_SESSION_ID;

for (const k of [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_PREFIX',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
]) {
  delete process.env[k];
}

/**
 * Executor session vars (AISDLC-1153): an executor shell exports these and the lease-push
 * preflight then refuses `not-task-worktree`. Mirrors HIERARCHY_SESSION_ENV_VARS in
 * pipeline-cli/src/hierarchy/session-env.ts (a test fails on drift).
 */
const HIERARCHY_SESSION_ENV_VARS = [
  'AI_SDLC_HIERARCHY_SESSION',
  'AI_SDLC_HIERARCHY_ROLE',
  'AI_SDLC_EXECUTOR_TASK',
  'AI_SDLC_HIERARCHY_LAUNCH_PROMPT',
  'CLAUDE_PROJECT_DIR',
  'AI_SDLC_GH_CALL_LOG',
  'AI_SDLC_WORKFLOW_STATE',
  // AISDLC-1694: a run's trace id must not leak into test records.
  'AI_SDLC_TRACE_ID',
  'TRACEPARENT',
];
for (const k of HIERARCHY_SESSION_ENV_VARS) delete process.env[k];
