import { now as clock } from './clock.js';

/** How long ago `iso` was, as "5m", "3h" or "12d"; null when it is not a date. */
export function ageOf(
  iso: string | null | undefined,
  now: number = clock().getTime(),
): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 60) return 'now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

/** An age of `ageOf` as a moment in the past: "just now" or "5m ago". */
export const agoOf = (age: string): string => (age === 'now' ? 'just now' : `${age} ago`);

/** Sorts oldest first; an entry without a date goes last. */
export const byOldest = (a: string | undefined, b: string | undefined): number => {
  const ta = a ? Date.parse(a) : NaN;
  const tb = b ? Date.parse(b) : NaN;
  if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
  if (Number.isNaN(ta)) return 1;
  if (Number.isNaN(tb)) return -1;
  return ta - tb;
};
