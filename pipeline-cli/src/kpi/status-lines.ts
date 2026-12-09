/**
 * The `KPI` lines of `cli-hierarchy status` (RFC-0063 phase 3, AISDLC-1533): one per breached KPI,
 * that is one with an open episode, and none when nothing is breached.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { listDecisions } from '../decisions/projection.js';
import {
  BREACH_STATE_FILENAME,
  causeLabel,
  episodeViews,
  formatSpan,
  type EpisodeView,
} from './episode-view.js';
import { DEFAULT_ACKNOWLEDGE_WITHIN, durationMs, loadKpiTargets } from './targets.js';

function lastReading(boardDir: string, kpi: string): string | undefined {
  try {
    const state = JSON.parse(readFileSync(path.join(boardDir, BREACH_STATE_FILENAME), 'utf-8'));
    return state?.kpis?.[kpi]?.series?.at(-1)?.value;
  } catch {
    return undefined;
  }
}

export function kpiStatusLines(workDir: string, boardDir: string, now: Date): string[] {
  const load = loadKpiTargets(workDir);
  const targets = load.status === 'ok' ? load.targets : {};
  const open: EpisodeView[] = episodeViews(listDecisions({ workDir }).decisions).filter(
    (v) => v.state === 'open',
  );
  return open.map((v) => {
    const t = (targets as Record<string, { target: unknown; acknowledgeWithin?: string }>)[v.kpi];
    const reading = lastReading(boardDir, v.kpi);
    const age = formatSpan(now.getTime() - Date.parse(v.openedAt));
    const ack = v.cause
      ? `cause: ${causeLabel(v)}`
      : `not acknowledged, window ends ${new Date(
          Date.parse(v.openedAt) + durationMs(t?.acknowledgeWithin ?? DEFAULT_ACKNOWLEDGE_WITHIN),
        ).toISOString()}`;
    return `KPI ${v.kpi}: breached, episode ${v.id} open ${age}${reading ? `, now ${reading}` : ''}${t ? `, target ${JSON.stringify(t.target)}` : ''}; owner ${v.owner}; ${ack}`;
  });
}
