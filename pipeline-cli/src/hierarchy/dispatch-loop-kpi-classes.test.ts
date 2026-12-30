// AISDLC-1969: which KPI episode and PR alarm lines wake the planner, fed from the real formatters.
import { describe, expect, it } from 'vitest';

import { formatKpiEpisodes, type KpiEpisodeTickResult } from '../kpi/episode.js';
import { formatPrAlarms, type PrAlarmResult } from '../kpi/pr-alarms.js';
import { kpiLineNeedsAction } from './dispatch-loop.js';

const episodes = (over: Record<string, unknown>): string[] =>
  formatKpiEpisodes({
    opened: [],
    closed: [],
    wakes: [],
    notices: [],
    duplicates: [],
    ...over,
  } as unknown as KpiEpisodeTickResult);

const alarms = (over: Record<string, unknown>): string[] =>
  formatPrAlarms({
    alarms: [],
    closed: [],
    routed: [],
    ...over,
  } as unknown as PrAlarmResult);

const alarm = (routed: boolean) => ({
  cause: 'late-pr',
  text: 'PR #7 is late',
  decisionId: 'DEC-1',
  owner: 'operator-dispatch',
  routed,
});

const cases: Array<[name: string, lines: string[], needsAction: boolean]> = [
  ['episode opened', episodes({ opened: [{ kpi: 'k', decisionId: 'DEC-1' }] }), true],
  [
    'episode reopened',
    episodes({ opened: [{ kpi: 'k', decisionId: 'DEC-2', reopenOf: 'DEC-1' }] }),
    true,
  ],
  ['invalid targets', episodes({ configError: 'spec.bogus' }), true],
  [
    'episode closed',
    episodes({ closed: [{ kpi: 'k', decisionId: 'DEC-1', recoveryHours: 1 }] }),
    false,
  ],
  ['model woken', episodes({ wakes: [{ kpi: 'k', decisionId: 'DEC-1', kind: 'opened' }] }), false],
  ['operator notified', episodes({ notices: [{ key: 'kpi-unacknowledged/DEC-1' }] }), false],
  [
    'duplicate',
    episodes({ duplicates: [{ kpi: 'k', decisionId: 'DEC-2', duplicateOf: 'DEC-1' }] }),
    false,
  ],
  ['routed alarm', [alarms({ alarms: [alarm(true)] })[0]!], true],
  ['alarm needing no answer', [alarms({ alarms: [alarm(false)] })[0]!], false],
  ['counts by cause', [alarms({ alarms: [alarm(true)] })[1]!], false],
  ['late-pr closed', alarms({ closed: [{ text: 'merged', decisionId: 'DEC-1' }] }), false],
  [
    'late-pr unexplained',
    alarms({ routed: [{ text: 'PR #7', decisionId: 'DEC-1', owner: 'operator-dispatch' }] }),
    true,
  ],
];

describe('KPI line classes', () => {
  it.each(cases)('%s', (_name, lines, needsAction) => {
    expect(lines).toHaveLength(1);
    expect(kpiLineNeedsAction(lines[0]!)).toBe(needsAction);
  });
});
