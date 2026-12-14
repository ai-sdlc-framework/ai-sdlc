import os from 'node:os';
import { answerDecision } from '@ai-sdlc/pipeline-cli/decisions-read';
import {
  down,
  hold,
  resume,
  restart,
  up,
  writeDeps,
  readRoster,
} from '@ai-sdlc/pipeline-cli/hierarchy';
import { listWorktrees } from '@ai-sdlc/pipeline-cli/worktrees';
import type { WriteCallName, calls } from '@ai-sdlc/control-contract';
import type { z } from 'zod';
import {
  editorCommand,
  spawnDetached,
  terminalCommand,
  type Command,
  type Launch,
} from './launch.js';
import { now } from './clock.js';

/** The functions of the seams the write calls reach. The service adds no write of its own. */
export interface WriteSeam {
  answerDecision: typeof answerDecision;
  writeDeps: typeof writeDeps;
  up: typeof up;
  down: typeof down;
  restart: typeof restart;
  hold: typeof hold;
  resume: typeof resume;
}

export const defaultSeam: WriteSeam = {
  answerDecision,
  writeDeps,
  up,
  down,
  restart,
  hold,
  resume,
};

/** What a write call needs beyond the project: who the writes are recorded for, and the seams. */
export interface WriteContext {
  projectRoot: string;
  /** Who the service records as the author of a write. */
  operator: string;
  seam?: WriteSeam;
  /** Replaces the process runner of the hierarchy seam (tests). */
  run?: Parameters<typeof writeDeps>[1];
  /** Replaces the program launcher (tests). */
  launch?: Launch;
  platform?: NodeJS.Platform;
}

type Params<N extends WriteCallName> = z.output<(typeof calls)[N]['request']>;
type Refusal = { ok: false; reason: string };

const refuse = (reason: string): Refusal => ({ ok: false, reason });
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * The identity the service records for a write: the local operator it runs for. The token is the
 * service's only credential, so whoever holds it is that operator; the executor role is kept
 * from the token by the hook rule `control-service-access`.
 */
export function operatorIdentity(
  env: NodeJS.ProcessEnv = process.env,
  username: () => string = () => os.userInfo().username,
): string {
  const named = env.AI_SDLC_OPERATOR?.trim();
  if (named) return named.startsWith('operator') ? named : `operator:${named}`;
  try {
    return `operator:${username()}`;
  } catch {
    return 'operator';
  }
}

/** Runs a write and turns a thrown error into the refusal the app shows. */
async function guarded<T>(fn: () => T | Promise<T>): Promise<T | Refusal> {
  try {
    return await fn();
  } catch (err) {
    return refuse(message(err));
  }
}

/** Every page of a seam list, to find one entry in it. */
function findEntry<T>(
  page: (cursor: string | undefined) => { items: T[]; cursor: string | null },
  match: (item: T) => boolean,
): T | undefined {
  let cursor: string | undefined;
  for (let guard = 0; guard < 1000; guard += 1) {
    const p = page(cursor);
    const hit = p.items.find(match);
    if (hit) return hit;
    if (p.cursor === null) return undefined;
    cursor = p.cursor;
  }
  return undefined;
}

async function launchCommand(ctx: WriteContext, cmd: Command): Promise<{ ok: true } | Refusal> {
  if ('reason' in cmd) return refuse(cmd.reason);
  return (ctx.launch ?? spawnDetached)(cmd.program, cmd.args);
}

export const writeHandlers: {
  [N in WriteCallName]: (p: Params<N>, ctx: WriteContext) => unknown;
} = {
  'decisions.answer': (p, ctx) =>
    guarded(() => {
      if (p.by !== ctx.operator) {
        return refuse(`by must be the operator this service records (${ctx.operator})`);
      }
      const seam = ctx.seam ?? defaultSeam;
      const r = seam.answerDecision({
        projectRoot: ctx.projectRoot,
        decisionId: p.decisionId,
        optionId: p.optionId,
        by: p.by,
        rationale: p.rationale,
        // The caller is the token's holder, the operator; the CLI's check of the process tree
        // (`verifyClaim`) guards against a roster session claiming that rank, which the hook rule
        // `control-service-access` keeps from the token.
      });
      if (!r.ok) return refuse(r.reason);
      return {
        ok: true as const,
        decisionId: r.decisionId,
        chosenOptionId: r.chosenOptionId,
        event: r.event as unknown as Record<string, unknown>,
        ...(r.unblocked === undefined ? {} : { unblocked: r.unblocked }),
      };
    }),

  'hierarchy.up': (p, ctx) =>
    guarded(async () => {
      const seam = ctx.seam ?? defaultSeam;
      const deps = seam.writeDeps({ projectRoot: ctx.projectRoot }, ctx.run);
      const r = await seam.up(deps, { executors: p.executors ?? 0 });
      return { ok: true as const, started: r.started, existing: r.existing, warnings: r.warnings };
    }),

  'hierarchy.down': (p, ctx) =>
    guarded(async () => {
      const seam = ctx.seam ?? defaultSeam;
      const deps = seam.writeDeps({ projectRoot: ctx.projectRoot }, ctx.run);
      const r = await seam.down(deps, p.session === undefined ? {} : { role: p.session });
      return { ok: true as const, stopped: r.stopped, refused: r.refused };
    }),

  'hierarchy.restart': (p, ctx) =>
    guarded(async () => {
      if (!p.all && !p.session) return refuse('name a session, or ask for all');
      const seam = ctx.seam ?? defaultSeam;
      const deps = seam.writeDeps({ projectRoot: ctx.projectRoot }, ctx.run);
      const r = await seam.restart(deps, p.all ? { all: true } : { session: p.session });
      return { ok: true as const, ...r };
    }),

  'hierarchy.hold': (p, ctx) =>
    guarded(() => {
      const seam = ctx.seam ?? defaultSeam;
      const deps = seam.writeDeps({ projectRoot: ctx.projectRoot }, ctx.run);
      return seam.hold({ boardDir: deps.boardDir, now }, { reason: p.reason, by: ctx.operator });
    }),

  'hierarchy.resume': (_p, ctx) =>
    guarded(() => {
      const seam = ctx.seam ?? defaultSeam;
      const deps = seam.writeDeps({ projectRoot: ctx.projectRoot }, ctx.run);
      return seam.resume({ boardDir: deps.boardDir, now }, { by: ctx.operator });
    }),

  'worktrees.openInEditor': (p, ctx) =>
    guarded(() => {
      const entry = findEntry(
        (cursor) => listWorktrees(ctx.projectRoot, { cursor, limit: 200 }),
        (w) => w.path === p.worktree,
      );
      if (!entry) return refuse('not-a-registered-worktree');
      return launchCommand(ctx, editorCommand(entry.path, ctx.platform ?? process.platform));
    }),

  'hierarchy.openTerminal': (p, ctx) =>
    guarded(() => {
      const entry = findEntry(
        (cursor) => readRoster({ projectRoot: ctx.projectRoot }, { cursor, limit: 200 }),
        (e) => e.name === p.session,
      );
      if (!entry) return refuse('not-a-roster-session');
      return launchCommand(
        ctx,
        terminalCommand(entry.tmuxSession, ctx.platform ?? process.platform),
      );
    }),
};
