/**
 * Imported by every `node --test` suite that starts the SessionStart or SubagentStart hook
 * (AISDLC-1901). Those hooks append to the run record of the claim the session holds, and a
 * direct `node --test <file>` loads no preload, so this points the record, the logs and the
 * board at a temp folder and drops the variables that name the running session and its task.
 * A test that needs a board passes `AI_SDLC_DISPATCH_BOARD_DIR` to the hook itself.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'ai-sdlc-hook-suite-'));
process.env.AI_SDLC_RUNS_DIR = join(tmp, 'runs');
process.env.AI_SDLC_LOG_DIR = join(tmp, 'logs');
process.env.AI_SDLC_DISPATCH_BOARD_DIR = join(tmp, 'dispatch');
for (const key of [
  'AI_SDLC_HIERARCHY_SESSION',
  'AI_SDLC_ACTIVE_TASK_ID',
  'AI_SDLC_EXECUTOR_TASK',
  'CLAUDE_CODE_SESSION_ID',
]) {
  delete process.env[key];
}
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
