import { describe, expect, it } from 'vitest';

import { formatHeldPrs, heldPrsArgs, listHeldPrs } from './held-prs.js';
import type { CommandRunner } from './types.js';

const rows = [
  { number: 1, state: 'open', updated_at: '2026-12-06T10:00:00Z', pull_request: {} },
  {
    number: 2,
    state: 'closed',
    updated_at: '2026-12-06T09:00:00Z',
    pull_request: { merged_at: 'x' },
  },
  { number: 3, state: 'closed', updated_at: '2026-12-06T09:00:00Z', pull_request: {} },
  { number: 4, state: 'open', updated_at: '2026-12-06T09:00:00Z' },
  { state: 'open', pull_request: {} },
];
const ok =
  (out: string): CommandRunner =>
  () => ({ status: 0, stdout: out, stderr: '' });

describe('held PRs in status', () => {
  it('reads the label through the REST issues API', async () => {
    expect(heldPrsArgs()).toEqual([
      'api',
      'repos/{owner}/{repo}/issues?labels=ai-sdlc%2Fhold&state=all&per_page=100',
    ]);
  });

  it('classifies open, merged and closed PRs and skips plain issues', async () => {
    expect((await listHeldPrs(ok(JSON.stringify(rows)), '/')).map((h) => [h.pr, h.state])).toEqual([
      [1, 'open'],
      [2, 'merged'],
      [3, 'closed'],
    ]);
  });

  it('returns nothing when gh fails or prints junk', async () => {
    expect(await listHeldPrs(() => ({ status: 1, stdout: '', stderr: 'x' }), '/')).toEqual([]);
    expect(await listHeldPrs(ok('not json'), '/')).toEqual([]);
  });

  it('prints one line per PR with its age and flags merged or closed as stale', async () => {
    const held = await listHeldPrs(ok(JSON.stringify(rows)), '/');
    const lines = formatHeldPrs(held, Date.parse('2026-12-06T11:00:00Z'));
    expect(lines[0]).toBe('HELD PR #1 (ai-sdlc/hold) age 1h0m, no date');
    expect(lines[1]).toMatch(/#2 .* age 2h0m, no date: STALE, PR is merged/);
    expect(lines[2]).toMatch(/STALE, PR is closed.*pr-hold 3 --clear/);
  });

  it('prints the hold date, or no date, and marks an expired one', async () => {
    const now = Date.parse('2026-12-06T11:00:00Z');
    const lines = formatHeldPrs(
      [
        {
          pr: 1,
          state: 'open',
          updatedAt: '2026-12-06T10:00:00Z',
          holdUntil: '2026-12-09T00:00:00.000Z',
        },
        {
          pr: 2,
          state: 'open',
          updatedAt: '2026-12-06T10:00:00Z',
          holdUntil: '2026-12-05T00:00:00.000Z',
        },
        { pr: 3, state: 'open', updatedAt: '2026-12-06T10:00:00Z' },
      ],
      now,
    );
    expect(lines[0]).toBe('HELD PR #1 (ai-sdlc/hold) age 1h0m, until 2026-12-09T00:00:00.000Z');
    expect(lines[1]).toMatch(/until 2026-12-05T00:00:00.000Z EXPIRED$/);
    expect(lines[2]).toMatch(/no date$/);
  });
});
