/**
 * Turns a `--period` value into the calendar range a report covers.
 */

import { parsePeriod } from '@ai-sdlc/pipeline-cli/governance-inputs';
import type { PeriodKind } from './types.js';

const DAY_MS = 86_400_000;

export interface ReportPeriod {
  kind: PeriodKind;
  duration: 'P1W' | 'P2W' | 'P3M' | 'P1Y';
  /** Inclusive start, epoch ms (UTC midnight). */
  start: number;
  /** Exclusive end, epoch ms (UTC midnight). */
  end: number;
  /** File name stem, for example `quarterly-2026-Q1`. */
  slug: string;
}

function day(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function parseDay(value: string): number {
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(ms) || day(ms) !== value) {
    throw new Error(`Invalid --end date "${value}"; use YYYY-MM-DD.`);
  }
  return ms;
}

/** A period whose first and last day come from the compliance audit's parser. */
function calendar(period: string): { start: number; end: number } {
  const { start, end } = parsePeriod(period);
  return { start: parseDay(start), end: parseDay(end) + DAY_MS };
}

function quarterly(year: number, quarter: number): ReportPeriod {
  const label = `${year}-Q${quarter}`;
  return { kind: 'quarterly', duration: 'P3M', ...calendar(label), slug: `quarterly-${label}` };
}

/** ISO 8601 week label of the week starting on `monday`. */
function isoWeek(monday: number): string {
  const thursday = monday + 3 * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(year, 0, 1)) / (7 * DAY_MS)) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/**
 * `endDay` picks the period that holds that day (for a sprint, the last day of
 * the two weeks). Without it the last complete period before `today` is used.
 * A quarter may also be named directly, for example `2026-Q1`.
 */
export function resolvePeriod(value: string, today: Date, endDay?: string): ReportPeriod {
  const named = /^(\d{4})-Q([1-4])$/.exec(value);
  if (named) return quarterly(Number(named[1]), Number(named[2]));

  const midnight = parseDay(today.toISOString().slice(0, 10));
  const chosen = endDay === undefined ? undefined : parseDay(endDay);
  switch (value) {
    case 'weekly': {
      const anchor = chosen ?? midnight - 7 * DAY_MS;
      const start = anchor - ((new Date(anchor).getUTCDay() + 6) % 7) * DAY_MS;
      return {
        kind: 'weekly',
        duration: 'P1W',
        start,
        end: start + 7 * DAY_MS,
        slug: `weekly-${isoWeek(start)}`,
      };
    }
    case 'sprint': {
      const end = (chosen ?? midnight - DAY_MS) + DAY_MS;
      const start = end - 14 * DAY_MS;
      return { kind: 'sprint', duration: 'P2W', start, end, slug: `sprint-${day(start)}` };
    }
    case 'quarterly': {
      let anchor = chosen;
      if (anchor === undefined) {
        const now = new Date(midnight);
        anchor = Date.UTC(now.getUTCFullYear(), Math.floor(now.getUTCMonth() / 3) * 3, 1) - DAY_MS;
      }
      const at = new Date(anchor);
      return quarterly(at.getUTCFullYear(), Math.floor(at.getUTCMonth() / 3) + 1);
    }
    case 'annual': {
      const year = new Date(chosen ?? midnight).getUTCFullYear() - (chosen === undefined ? 1 : 0);
      return {
        kind: 'annual',
        duration: 'P1Y',
        ...calendar(`${year}-01-01..${year}-12-31`),
        slug: `annual-${year}`,
      };
    }
    default:
      throw new Error(
        `Invalid --period "${value}"; use weekly, sprint, quarterly, annual or YYYY-QN.`,
      );
  }
}
