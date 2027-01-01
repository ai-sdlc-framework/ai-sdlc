import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { repoIdFor } from '@ai-sdlc/reference/log';

export const RUN_ID = 'a'.repeat(32);

/** Where a service given this home reads the run record and the transcripts, with no variable set. */
export const runsDirOf = (home: string): string => path.join(home, '.ai-sdlc', 'runs');
export const transcriptsDirOf = (home: string): string =>
  path.join(home, '.claude', 'projects', 'proj');

export const at = (second: number): string =>
  new Date(Date.UTC(2026, 11, 30, 10, 0, 0) + second * 1000).toISOString();

export function runEvent(home: string, second: number, event: Record<string, unknown>): void {
  mkdirSync(runsDirOf(home), { recursive: true });
  appendFileSync(
    path.join(runsDirOf(home), 'runs-2026-12.jsonl'),
    `${JSON.stringify({ v: 1, ts: at(second), ...event })}\n`,
  );
}

export const reply = (second: number, text: string): string =>
  JSON.stringify({
    type: 'assistant',
    timestamp: at(second),
    message: { content: [{ type: 'text', text }] },
  });

export function toolCall(second: number, id: string, input: unknown, output: string): string[] {
  return [
    JSON.stringify({
      type: 'assistant',
      timestamp: at(second),
      message: { content: [{ type: 'tool_use', id, name: 'Bash', input }] },
    }),
    JSON.stringify({
      type: 'user',
      timestamp: at(second + 1),
      message: { content: [{ type: 'tool_result', tool_use_id: id, content: output }] },
    }),
  ];
}

/** One recorded run of `root`, with a session transcript and a subagent. */
export function writeRun(
  home: string,
  root: string,
  lines: string[] = [reply(2, 'working'), ...toolCall(3, 'tool1', { command: 'ls' }, 'out')],
  opts: { runId?: string; taskId?: string; project?: string; second?: number } = {},
): void {
  const runId = opts.runId ?? RUN_ID;
  const second = opts.second ?? 0;
  const sessionId = `session-${runId.slice(0, 8)}`;
  const dir = transcriptsDirOf(home);
  mkdirSync(path.join(dir, sessionId, 'subagents'), { recursive: true });
  const transcript = path.join(dir, `${sessionId}.jsonl`);
  writeFileSync(transcript, `${lines.join('\n')}\n`);
  writeFileSync(
    path.join(dir, sessionId, 'subagents', 'agent-dev1.jsonl'),
    `${reply(5, 'agent says')}\n`,
  );
  const project = opts.project ?? repoIdFor(root);
  const taskId = opts.taskId ?? 'AISDLC-1';
  runEvent(home, second, { event: 'opened', runId, taskId, project });
  runEvent(home, second + 1, {
    event: 'session',
    runId,
    sessionId,
    harness: 'claude-code',
    transcript,
    reason: 'claim',
  });
  runEvent(home, second + 1, {
    event: 'agent',
    runId,
    sessionId,
    agentId: 'dev1',
    agentType: 'ai-sdlc:developer',
  });
}
