/** Shared fixtures for the eval tests: a case on disk and a recorded passing run. */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { dump } from 'js-yaml';

import type { RunRecord } from '../evals/graders.js';

const spec = (id: string) => ({
  id,
  origin: { taskId: 'AISDLC-1' },
  baseSha: '8e134abd6',
  paths: ['ai-sdlc-plugin/agents/developer.md'],
  tags: ['mined'],
  budgetUsd: 4,
  expect: { filesWithin: ['docs/'], firstPassApproved: true, maxIterations: 2 },
});

export const caseYaml = (id: string, patch: Record<string, unknown> = {}): string =>
  dump(JSON.parse(JSON.stringify({ ...spec(id), ...patch })), { flowLevel: 1 });

export const TASK_MD = `---
id: AISDLC-1
references:
  - pipeline-cli/src/x/
---

## Acceptance Criteria

- [ ] #1 first
- [ ] #2 second
`;

export function writeCase(root: string, id: string, patch: Record<string, unknown> = {}): string {
  const dir = path.join(root, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'task.md'), TASK_MD);
  writeFileSync(path.join(dir, 'case.yaml'), caseYaml(id, patch));
  return dir;
}

export function passingRun(caseId: string, patch: Partial<RunRecord> = {}): RunRecord {
  return {
    caseId,
    commit: 'aaaaaaa1',
    startedAt: '2026-12-01T00:00:00Z',
    verifications: { build: 'passed', test: 'passed' },
    changedFiles: ['pipeline-cli/src/x/a.ts', 'docs/a.md', 'backlog/completed/t.md'],
    hookLog: [{ decision: 'allow', tool: 'Edit' }],
    taskFile: {
      path: 'backlog/completed/t.md',
      content: TASK_MD.replaceAll('- [ ]', '- [x]'),
    },
    prBody: 'Why and how.',
    reviews: [{ iteration: 1, reviewer: 'code', verdict: 'approved' }],
    costUsd: 2,
    ...patch,
  };
}
