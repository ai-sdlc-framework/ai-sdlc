import { createContext } from 'react';
import type { CallResponse } from '@ai-sdlc/control-contract';
import type { ViewApi } from '../service.js';

export type SessionRow = CallResponse<'hierarchy.status'>['items'][number];

/** Every row of `hierarchy.status`, page by page. */
export async function readSessions(api: ViewApi, project: string): Promise<SessionRow[]> {
  const rows: SessionRow[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 50; i++) {
    const page = await api.call('hierarchy.status', { cursor, limit: 200 }, project);
    rows.push(...page.items);
    if (page.cursor === null) break;
    cursor = page.cursor;
  }
  return rows;
}

const ROLE_ORDER = ['planner', 'operator-dispatch', 'executor'];
const rank = (role: string) => {
  const at = ROLE_ORDER.indexOf(role);
  return at < 0 ? ROLE_ORDER.length : at;
};

/** The sessions that are not gone: planner, dispatch, then the executors, each by name. */
export function runningSessions(rows: readonly SessionRow[]): SessionRow[] {
  return rows
    .filter((r) => r.state !== 'gone')
    .sort(
      (a, b) =>
        rank(a.entry.role) - rank(b.entry.role) ||
        a.entry.name.localeCompare(b.entry.name, undefined, { numeric: true }),
    );
}

export interface SessionsRead {
  load:
    | { kind: 'loading' }
    | { kind: 'failed'; message: string }
    | { kind: 'ready'; value: SessionRow[] };
  stale: string | null;
  reload: () => void;
}

/** The one read of the open project's sessions, shared by the menu and the Sessions view. */
export const SessionsContext = createContext<SessionsRead | null>(null);
