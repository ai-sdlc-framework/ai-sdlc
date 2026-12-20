/**
 * AISDLC-1665: tells the running planner that research was requested, so it does not wait for its
 * next orient. Requests of one board inside a short window go as one line. The line is queued for the
 * dispatch session, which sends it with `$.session.send` on its next tick: a raw socket write is
 * dropped by the harness while reporting success (AISDLC-1464). Queued is not received. A notice that
 * cannot be queued is logged and reported, never retried: the request record stands and orient lists it.
 */
import { readRosterChecked, writeMessageRequest } from '@ai-sdlc/pipeline-cli/hierarchy';
import { now } from './clock.js';

/** How long the first request of a line waits for more. */
export const RESEARCH_NOTIFY_WINDOW_MS = 5000;
const MAX_TITLE = 200;

/** `not-queued`: nothing will deliver it (no running dispatch session) or the write failed. */
export type PlannerNotice = 'queued' | 'no-planner' | 'not-queued';

export interface ResearchNotifierOptions {
  windowMs?: number;
  log?: (line: string) => void;
}

export interface ResearchNotifier {
  /** Adds a request to the next line; resolves once that line is queued or not. Never rejects. */
  notify(boardDir: string, decisionId: string, title: string): Promise<PlannerNotice>;
  /** Queues what is waiting now. */
  flush(): void;
}

interface Batch {
  titles: Map<string, string>;
  done: Promise<PlannerNotice>;
  send(): void;
}

function lineFor(titles: Map<string, string>): string {
  const [first] = titles;
  const named =
    titles.size === 1 && first ? `${first[0]} ${first[1]}`.trim() : [...titles.keys()].join(', ');
  return `research requested: ${named}; run the decision-rubric research step and attach the ledger`;
}

/** A title on one line: the planner reads each line as separate input. */
function oneLine(title: string): string {
  return title
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ')
    .trim()
    .slice(0, MAX_TITLE);
}

export function createResearchNotifier(opts: ResearchNotifierOptions = {}): ResearchNotifier {
  const batches = new Map<string, Batch>();
  const log = opts.log ?? ((line: string) => void process.stderr.write(`${line}\n`));

  function queue(boardDir: string, text: string): PlannerNotice {
    const missed = (notice: PlannerNotice, why: string): PlannerNotice => {
      log(`research request: the planner was not notified: ${why}`);
      return notice;
    };
    try {
      const running = readRosterChecked(boardDir).roster.sessions.filter(
        (e) => e.status === 'running',
      );
      const planner = running.find((e) => e.role === 'planner');
      if (!planner) return missed('no-planner', 'no running planner session in the roster');
      if (!running.some((e) => e.role === 'operator-dispatch')) {
        return missed('not-queued', 'no running dispatch session to deliver the notice');
      }
      writeMessageRequest(boardDir, planner.name, text, now());
      return 'queued';
    } catch (err) {
      return missed('not-queued', err instanceof Error ? err.message : String(err));
    }
  }

  function open(boardDir: string): Batch {
    const titles = new Map<string, string>();
    let resolve!: (notice: PlannerNotice) => void;
    const done = new Promise<PlannerNotice>((r) => (resolve = r));
    const send = (): void => {
      clearTimeout(timer);
      batches.delete(boardDir);
      resolve(queue(boardDir, lineFor(titles)));
    };
    const timer = setTimeout(send, opts.windowMs ?? RESEARCH_NOTIFY_WINDOW_MS);
    const batch = { titles, done, send };
    batches.set(boardDir, batch);
    return batch;
  }

  return {
    notify(boardDir, decisionId, title) {
      const batch = batches.get(boardDir) ?? open(boardDir);
      batch.titles.set(decisionId, oneLine(title));
      return batch.done;
    },
    flush() {
      for (const batch of [...batches.values()]) batch.send();
    },
  };
}
