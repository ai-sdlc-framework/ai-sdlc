import { useEffect, useState } from 'react';
import { byOldest } from '../age.js';
import type { ProjectRow, ViewApi } from '../service.js';
import { COALESCE_MS } from '../views/use-view.js';
import {
  readHostWarnings,
  readProjectNotices,
  type WaitingItem,
  type WaitingKind,
} from './notices.js';

export type { WaitingItem, WaitingKind } from './notices.js';

const RANK: Record<WaitingKind, number> = {
  warning: -1,
  decision: 0,
  escalation: 1,
  failed: 2,
  'held-pr': 3,
  held: 4,
};

/** Warnings about this computer first, then open decisions, then failed, then held; oldest first within each. */
export function orderWaiting(items: WaitingItem[]): WaitingItem[] {
  return [...items].sort((a, b) => RANK[a.kind] - RANK[b.kind] || byOldest(a.since, b.since));
}

/** What waits for a person in every available project, kept current from change events. */
export function useWaiting(api: ViewApi, projects: ProjectRow[]) {
  const [state, setState] = useState<{
    items: WaitingItem[];
    loading: boolean;
    error: string | null;
  }>({
    items: [],
    loading: true,
    error: null,
  });
  const [version, setVersion] = useState(0);
  const names = projects
    .filter((p) => p.available)
    .map((p) => p.id)
    .join('\n');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = api.subscribeEvents(() => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        setVersion((v) => v + 1);
      }, COALESCE_MS);
    });
    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
    };
  }, [api]);
  useEffect(() => {
    let live = true;
    const list = names === '' ? [] : names.split('\n');
    Promise.all([
      ...list.slice(0, 1).map((p) => readHostWarnings(api.call, p)),
      ...list.map((p) => readProjectNotices(api.call, p)),
    ]).then(
      (all) => live && setState({ items: orderWaiting(all.flat()), loading: false, error: null }),
      (e: unknown) =>
        live &&
        setState((s) => ({
          ...s,
          loading: false,
          error: e instanceof Error ? e.message : String(e),
        })),
    );
    return () => {
      live = false;
    };
  }, [api, names, version]);
  return state;
}
