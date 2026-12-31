import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { recordModelCall, type DirectCallInput } from '@ai-sdlc/reference';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeSpendFixture } from '../__test-helpers/spend-fixture.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { runKpiCli } from '../cli/kpi.js';
import {
  computeSpend,
  loadSpendEvents,
  renderSpendDigestBlock,
  renderSpendText,
  rungFromFrontmatter,
} from './spend.js';

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'spend-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const d of dirs.splice(0)) removeFixtureDir(d);
});

const call = (usageDir: string, extra: Partial<DirectCallInput>): void => {
  recordModelCall(
    {
      ts: '2026-10-16T09:30:00Z',
      provider: 'anthropic',
      model: 'sonnet',
      tokens: { input: 1000 },
      scope: 'framework',
      ...extra,
    },
    { dir: usageDir },
  );
};

describe('spend report from the usage ledger', () => {
  it('shows developer and reviewer tokens of one PR with rung and PR state', async () => {
    const dir = tmp();
    const { usageDir } = writeSpendFixture(dir);
    const report = computeSpend(await loadSpendEvents({ dir, usageDir, pr: 7 }));
    expect(report.prs).toHaveLength(1);
    const pr = report.prs[0]!;
    expect(pr.developerTokens).toBe(120);
    expect(pr.byRung).toEqual({ '4': 145 });
    expect(pr.lines.map((l) => [l.agent, l.rung, l.state, l.inputTokens])).toEqual([
      ['developer', '4', 'pre-pr', 103],
      ['developer', '4', 'pending', 13],
      ['code-reviewer', '4', 'armed-clean', 23],
    ]);
    const text = renderSpendText(report, true);
    expect(text).toContain('#7: 145 tokens (rung 4: 145)');
    expect(text).toContain('rung 4 code-reviewer sonnet in 23 out 2 calls 1 state armed-clean');
  });

  it('lists a role without a rung as unrated and counts it, judgment as rung 2', async () => {
    const dir = tmp();
    const { usageDir } = writeSpendFixture(dir);
    call(usageDir, { agentRole: 'Explore', taskId: 'AISDLC-1' });
    call(usageDir, { agentRole: 'judgment:review.routing', taskId: 'AISDLC-1' });
    const report = computeSpend(await loadSpendEvents({ dir, usageDir }));
    expect(report.prs[0]!.byRung).toEqual({ '2': 1000, '4': 145, unrated: 1000 });
    expect(report.prs[0]!.totalTokens).toBe(2145);
    expect(report.totalTokens).toBe(2145);
    expect(renderSpendText(report, false)).toContain('unrated: 1,000');
  });

  it('keeps calls without a task out of the PR rows and drops other repositories', async () => {
    const dir = tmp();
    const { usageDir } = writeSpendFixture(dir);
    call(usageDir, { agentRole: 'main-session', repo: basename(dir) });
    call(usageDir, { agentRole: 'main-session', repo: 'another-repo' });
    call(usageDir, { agentRole: 'main-session', scope: 'other' });
    const events = await loadSpendEvents({ dir, usageDir });
    const report = computeSpend(events);
    expect(report.unattributed!.totalTokens).toBe(1000);
    expect(report.prs.map((p) => p.key)).toEqual(['#7']);
    expect(report.total.max).toBe(145);
    expect(renderSpendText(report, false)).toContain('unattributed: 1,000 tokens');
    expect(renderSpendDigestBlock(events, 'x')).toContain('Not attributed to a PR or task: 1,000');
  });

  it('picks the PR of the task that was open at the call, and filters by time', async () => {
    const dir = tmp();
    const { usageDir } = writeSpendFixture(dir);
    writeFileSync(
      join(dir, '.ai-sdlc', 'dispatch', 'landing', '9.json'),
      JSON.stringify({ pr: 9, kind: 'task', taskId: 'AISDLC-1', history: [] }),
    );
    call(usageDir, { agentRole: 'developer', taskId: 'AISDLC-1', ts: '2026-10-17T00:00:00Z' });
    call(usageDir, { agentRole: 'developer', taskId: 'AISDLC-2' });
    const later = await loadSpendEvents({ dir, usageDir, since: '2026-10-17T00:00:00Z' });
    expect(later.map((e) => e.prNumber)).toEqual([9]);
    const all = computeSpend(await loadSpendEvents({ dir, usageDir }));
    expect(all.prs.map((p) => p.key).sort()).toEqual(['#7', '#9', 'AISDLC-2']);
  });

  it('handles an empty ledger', async () => {
    const dir = tmp();
    const events = await loadSpendEvents({ dir, usageDir: join(dir, 'none') });
    expect(renderSpendText(computeSpend(events), false)).toContain('No spend');
    expect(renderSpendDigestBlock(events, 'x')).toContain('None.');
  });

  it('`cli-kpi spend` reads the ledger', async () => {
    const dir = tmp();
    const { usageDir } = writeSpendFixture(dir);
    vi.stubEnv('AI_SDLC_USAGE_DIR', usageDir);
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await runKpiCli(['spend', '--pr', '7', '--dir', dir, '--since', '2026-10-01']);
    await runKpiCli([
      'spend',
      '--json',
      '--dir',
      dir,
      '--board-dir',
      join(dir, '.ai-sdlc', 'dispatch'),
    ]);
    expect(String(out.mock.calls[0]![0])).toContain('#7: 145 tokens');
    expect(JSON.parse(String(out.mock.calls[1]![0])).totalByRung).toEqual({ '4': 145 });
  });

  it('reads rung from agent frontmatter', () => {
    const d = tmp();
    mkdirSync(join(d, 'ai-sdlc-plugin', 'agents'), { recursive: true });
    writeFileSync(join(d, 'ai-sdlc-plugin', 'agents', 'a.md'), '---\nname: a\nrung: 3\n---\nx');
    expect(rungFromFrontmatter(d, 'a')).toBe(3);
    expect(rungFromFrontmatter(d, 'missing')).toBeUndefined();
    expect(rungFromFrontmatter(d, '../agents/a')).toBeUndefined();
  });
});
