/** Usage ledger, landing record and agent frontmatter for the spend report tests. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { recordModelCall } from '@ai-sdlc/reference';

export function writeSpendFixture(dir: string): { usageDir: string } {
  const usageDir = join(dir, 'usage');
  const agents = join(dir, 'ai-sdlc-plugin', 'agents');
  const landing = join(dir, '.ai-sdlc', 'dispatch', 'landing');
  mkdirSync(agents, { recursive: true });
  mkdirSync(landing, { recursive: true });
  for (const a of ['developer', 'code-reviewer']) {
    writeFileSync(join(agents, `${a}.md`), `---\nname: ${a}\nrung: 4\n---\nbody\n`);
  }
  writeFileSync(
    join(landing, '7.json'),
    JSON.stringify({
      pr: 7,
      kind: 'task',
      taskId: 'AISDLC-1',
      landed: '2026-10-16T11:00:00Z',
      history: [
        { ts: '2026-10-16T09:00:00Z', state: 'pending', action: 'none' },
        { ts: '2026-10-16T10:30:00Z', state: 'armed-clean', action: 'none' },
      ],
    }),
  );
  const call = (ts: string, agentRole: string, input: number): void => {
    recordModelCall(
      {
        ts,
        provider: 'anthropic',
        model: 'sonnet',
        tokens: { input, cacheRead: 3, output: 2 },
        agentRole,
        scope: 'framework',
        taskId: 'AISDLC-1',
      },
      { dir: usageDir },
    );
  };
  call('2026-10-16T08:00:00Z', 'ai-sdlc:developer', 100);
  call('2026-10-16T10:00:00Z', 'ai-sdlc:developer', 10);
  call('2026-10-16T10:45:00Z', 'ai-sdlc:code-reviewer', 20);
  return { usageDir };
}
