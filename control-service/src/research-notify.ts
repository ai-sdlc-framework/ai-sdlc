/**
 * AISDLC-1665: tells the running planner that research was requested, so it does not wait for its
 * next orient. Requests of one board inside a short window go as one line. A planner that cannot be
 * reached is logged and reported, never retried: the request record stands and orient lists it.
 */
import {
  createPlannerNotifier,
  createSocketSender,
  socketExists,
  type SocketSender,
} from '@ai-sdlc/pipeline-cli/planner-notify';

/** How long the first request of a line waits for more. */
export const RESEARCH_NOTIFY_WINDOW_MS = 5000;
/** How long one send may take before the planner counts as not reached. */
const SEND_TIMEOUT_MS = 2000;
const MAX_TITLE = 200;

export interface ResearchNotifierOptions {
  windowMs?: number;
  /** Replaces the socket write (tests). */
  send?: SocketSender;
  /** Replaces the socket existence check (tests). */
  exists?: (address: string) => boolean;
  log?: (line: string) => void;
}

export interface ResearchNotifier {
  /** Queues a request; resolves true once its line reached the planner. Never rejects. */
  notify(boardDir: string, decisionId: string, title: string): Promise<boolean>;
  /** Sends what is queued now. */
  flush(): void;
}

interface Batch {
  titles: Map<string, string>;
  done: Promise<boolean>;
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
  const socket = opts.send ?? createSocketSender;
  const log = opts.log ?? ((line: string) => void process.stderr.write(`${line}\n`));

  async function deliver(boardDir: string, text: string): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      let sent: void | Promise<void> = undefined;
      createPlannerNotifier(
        boardDir,
        undefined,
        undefined,
        (address, line) => (sent = socket(address, line)),
        opts.exists ?? socketExists,
      )(text);
      await Promise.race([
        sent,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('the send timed out')), SEND_TIMEOUT_MS);
        }),
      ]);
      return true;
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      log(`research request: the planner was not reached: ${why}`);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  function open(boardDir: string): Batch {
    const titles = new Map<string, string>();
    let resolve!: (reached: boolean) => void;
    const done = new Promise<boolean>((r) => (resolve = r));
    const send = (): void => {
      clearTimeout(timer);
      batches.delete(boardDir);
      void deliver(boardDir, lineFor(titles)).then(resolve);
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
