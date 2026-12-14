import { useEffect, useState } from 'react';
import { byOldest } from '../age.js';
import { openedAt, str } from '../views/DecisionsView.js';
import type { ProjectRow, ViewApi } from '../service.js';
import { COALESCE_MS } from '../views/use-view.js';

export type WaitingKind = 'decision' | 'failed' | 'held';

/** One thing that waits for a person. */
export interface WaitingItem {
  key: string;
  project: string;
  kind: WaitingKind;
  id: string;
  title: string;
  /** When it began waiting, if the service says. */
  since?: string;
}

const RANK: Record<WaitingKind, number> = { decision: 0, failed: 1, held: 2 };
const LIMIT = 200;

/** Open decisions first, then failed, then held; oldest first within each. */
export function orderWaiting(items: WaitingItem[]): WaitingItem[] {
  return [...items].sort((a, b) => RANK[a.kind] - RANK[b.kind] || byOldest(a.since, b.since));
}

/** One part of a project's list; a part that fails leaves the others in place. */
const safely = async (part: () => Promise<WaitingItem[]>): Promise<WaitingItem[]> =>
  part().catch(() => []);

async function readProject(api: ViewApi, project: string): Promise<WaitingItem[]> {
  const decisions = safely(async () => {
    const r = await api.call('decisions.list', { limit: LIMIT }, project);
    return r.items
      .filter((d) => d.status.lifecycle === 'open')
      .map((d) => ({
        key: `${project}/decision/${d.metadata.id}`,
        project,
        kind: 'decision' as const,
        id: d.metadata.id,
        title: str((d.spec as Record<string, unknown>).summary) ?? '(no summary)',
        since: openedAt(d),
      }));
  });
  const failed = safely(async () => {
    const r = await api.call('hierarchy.boardItems', { state: 'failed', limit: LIMIT }, project);
    return r.items.map((i) => ({
      key: `${project}/failed/${i.taskId}`,
      project,
      kind: 'failed' as const,
      id: i.taskId,
      title: i.title ?? i.outcome ?? 'failed',
      since: i.completedAt,
    }));
  });
  const held = safely(async () => {
    const r = await api.call('hierarchy.boardItems', { state: 'queued', limit: LIMIT }, project);
    return r.items
      .filter((i) => i.held)
      .map((i) => ({
        key: `${project}/held/${i.taskId}`,
        project,
        kind: 'held' as const,
        id: i.taskId,
        title: i.title ?? i.heldReason ?? 'held',
      }));
  });
  return (await Promise.all([decisions, failed, held])).flat();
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
    Promise.all(list.map((p) => readProject(api, p))).then(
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
