/** What became of the planner notice of a request made on this screen (AISDLC-1665). */
export interface PlannerNotice {
  requestedAt: string;
  outcome: 'queued' | 'no-planner' | 'not-queued';
}

export const NOTICE_TEXT: Record<PlannerNotice['outcome'], string> = {
  queued: 'The notice to the planner is queued; it has not started it yet.',
  'no-planner': 'The planner is not running; it will see this when it starts.',
  'not-queued': 'The planner was not notified; it will see this when it next orients.',
};
