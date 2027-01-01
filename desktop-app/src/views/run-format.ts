/** How the Runs view writes times, durations, outcomes and agents (RFC-0072). */
import type { CallResponse } from '@ai-sdlc/control-contract';

export type RunRow = Extract<CallResponse<'runs.list'>, { ok: true }>['items'][number];

/** Not in the run record: a finished attempt that a later attempt at the same task followed. */
export const SENT_BACK = 'sent back';

export function outcomeOf(run: RunRow, runs: readonly RunRow[]): string {
  const later = runs.some((r) => r.taskId === run.taskId && r.attempt > run.attempt);
  return run.outcome === 'success' && later ? SENT_BACK : run.outcome;
}

const two = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Local "09:02" on the day of `now`, else "Dec 30 09:02"; the text itself when it is no date. */
export function timeOf(iso: string, now: Date): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return iso;
  const clock = `${two(t.getHours())}:${two(t.getMinutes())}`;
  return t.toDateString() === now.toDateString()
    ? clock
    : `${MONTHS[t.getMonth()]} ${t.getDate()} ${clock}`;
}

/** "40 s", "12 min", "1 h 12"; "running" for a run with no end that is running, else nothing. */
export function lastedOf(run: RunRow): string {
  if (!run.end) return run.outcome === 'running' ? 'running' : '';
  const s = Math.max(0, Math.round((Date.parse(run.end) - Date.parse(run.start)) / 1000));
  if (Number.isNaN(s)) return '';
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${two(Math.floor(s / 60) % 60)}`;
}

/** "40 s", "12 min", "1 h 12" from `iso` to `now`. */
export function ageOf(iso: string, now: Date): string {
  return lastedOf({ start: iso, end: now.toISOString() } as RunRow);
}

type Waiting = NonNullable<
  Extract<CallResponse<'runs.show'>, { ok: true }>['run']['live']
>['waiting'][number];

export function waitingText({ reason, since, detail }: Waiting, now: Date): string {
  const age = since ? ` for ${ageOf(since, now)}` : '';
  if (reason === 'test-slot') return `Waiting for a test slot${age}.`;
  if (reason === 'decision') return `Waiting for decision ${detail ?? ''}${age}.`;
  if (reason === 'permission-prompt')
    return `Permission prompt at ${detail ?? 'its executor'}${age}.`;
  return `No activity${age}.`;
}

/** "ai-sdlc:correctness-reviewer" as "Correctness reviewer"; the main session is the executor. */
export function agentName(agentType: string): string {
  if (agentType === 'main') return 'Executor';
  const name = agentType.split(':').pop()!.replace(/-/g, ' ');
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The type in an entry's agent, which the reader writes as `<agent type>:<agent id>`. */
export const entryAgentName = (agent: string): string =>
  agent === 'main' ? 'executor' : agentName(agent.slice(0, agent.lastIndexOf(':'))).toLowerCase();
