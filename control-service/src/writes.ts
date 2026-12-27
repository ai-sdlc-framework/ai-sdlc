import { existsSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerProject } from '@ai-sdlc/pipeline-cli/control-registry';
import { answerDecision, showDecision } from '@ai-sdlc/pipeline-cli/decisions-read';
import { requestResearch } from '@ai-sdlc/pipeline-cli/research-request';
import {
  clearProposalRecord,
  readProposalRecord,
  requestProposal,
} from '@ai-sdlc/pipeline-cli/proposal-request';
import {
  down,
  hold,
  resume,
  restart,
  restartLoadout,
  setLoadout,
  up,
  writeDeps,
  readRoster,
  setTranscriptSettings,
} from '@ai-sdlc/pipeline-cli/hierarchy';
import { listWorktrees } from '@ai-sdlc/pipeline-cli/worktrees';
import type { TerminalCallName, WriteCallName, calls } from '@ai-sdlc/control-contract';
import type { z } from 'zod';
import {
  editorCommand,
  spawnDetached,
  terminalCommand,
  tmuxSocket,
  type Command,
  type Launch,
} from './launch.js';
import { now } from './clock.js';
import type { NoticeKind, PlannerNotice, ResearchNotifier } from './research-notify.js';

/** The functions of the seams the write calls reach. The service adds no write of its own. */
export interface WriteSeam {
  answerDecision: typeof answerDecision;
  requestResearch: typeof requestResearch;
  requestProposal: typeof requestProposal;
  readProposalRecord: typeof readProposalRecord;
  clearProposalRecord: typeof clearProposalRecord;
  writeDeps: typeof writeDeps;
  up: typeof up;
  down: typeof down;
  restart: typeof restart;
  restartLoadout: typeof restartLoadout;
  setLoadout: typeof setLoadout;
  hold: typeof hold;
  resume: typeof resume;
  registerProject: typeof registerProject;
  setTranscriptSettings: typeof setTranscriptSettings;
}

export const defaultSeam: WriteSeam = {
  answerDecision,
  requestResearch,
  requestProposal,
  readProposalRecord,
  clearProposalRecord,
  writeDeps,
  up,
  down,
  restart,
  restartLoadout,
  setLoadout,
  hold,
  resume,
  registerProject,
  setTranscriptSettings,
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
  /** The project registry `projects.add` writes; set by the service, never by a caller. */
  registryFile?: string;
  /** Brings the served set in line with the registry and says whether a root is served (the service). */
  registered?: (root: string) => { id: string; root: string; available: boolean } | undefined;
  /** Replaces the socket the Terminal app attaches through; null is the default server, undefined detects it (tests). */
  tmuxSocket?: string | null;
  /** Tells the planner about a research request (the service). */
  researchNotifier?: ResearchNotifier;
}

/** The write calls that act on one project's state or launch a program; the terminal calls belong to a connection. */
export type ProjectWriteCallName = Exclude<WriteCallName, TerminalCallName>;

type Params<N extends ProjectWriteCallName> = z.output<(typeof calls)[N]['request']>;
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
export function findEntry<T>(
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

/** The summary of a decision; empty when it cannot be read, which never fails a request. */
function decisionTitle(projectRoot: string, decisionId: string): string {
  try {
    const shown = showDecision({ projectRoot, decisionId });
    const spec = shown.found ? (shown.decision.spec as { summary?: unknown }) : undefined;
    return typeof spec?.summary === 'string' ? spec.summary : '';
  } catch {
    return '';
  }
}

/** Tells the planner about a written request; a failure only changes what is returned. */
async function notifyPlanner(
  ctx: WriteContext,
  decisionId: string,
  kind: NoticeKind,
): Promise<PlannerNotice> {
  try {
    const seam = ctx.seam ?? defaultSeam;
    const { boardDir } = seam.writeDeps({ projectRoot: ctx.projectRoot }, ctx.run);
    const title = decisionTitle(ctx.projectRoot, decisionId);
    return (await ctx.researchNotifier?.notify(boardDir, decisionId, title, kind)) ?? 'not-queued';
  } catch {
    return 'not-queued'; // the request stands; orient lists it
  }
}

/** The request the operator was shown, or null when it is gone or was replaced. */
function shownRequest(ctx: WriteContext, p: { decisionId: string; requestedAt: string }) {
  const seam = ctx.seam ?? defaultSeam;
  const record = seam.readProposalRecord({ projectRoot: ctx.projectRoot }, p.decisionId);
  return record?.requestedAt === p.requestedAt ? record : null;
}

const GONE = 'This proposal is no longer current; read the decision again.';

async function launchCommand(ctx: WriteContext, cmd: Command): Promise<{ ok: true } | Refusal> {
  if ('reason' in cmd) return refuse(cmd.reason);
  return (ctx.launch ?? spawnDetached)(cmd.program, cmd.args);
}

/**
 * Why a folder cannot be added, in plain words with no command in them, or null when it can. The
 * checks read the folder; they change nothing.
 */
export function folderRefusal(root: string): string | null {
  if (!path.isAbsolute(root)) return 'The folder path must be absolute.';
  let isDir = false;
  try {
    isDir = statSync(root).isDirectory();
  } catch {
    /* not there */
  }
  if (!isDir) return 'This path is not a folder.';
  let real = root;
  try {
    real = realpathSync(root);
  } catch {
    /* keep the given path */
  }
  if (!existsSync(path.join(real, '.git'))) {
    return 'This folder is not the top of a git work tree: choose the folder that holds the project, not one inside it.';
  }
  let hasConfig = false;
  try {
    hasConfig = statSync(path.join(real, '.ai-sdlc')).isDirectory();
  } catch {
    /* not there */
  }
  if (!hasConfig) return 'This folder is not an ai-sdlc project: it has no .ai-sdlc folder.';
  return null;
}

/**
 * `projects.add`: registers a folder through the seam's `registerProject`. It needs no project of
 * its own; the registry is written under the service's configuration directory and nothing under
 * the folder changes. `ctx.registered` brings the served set in line and finds the entry.
 */
export function addProject(
  p: { root: string },
  ctx: Pick<WriteContext, 'seam' | 'registryFile' | 'registered'>,
): unknown {
  return guarded(() => {
    if (!ctx.registryFile || !ctx.registered) return refuse('This service keeps no project list.');
    const why = folderRefusal(p.root);
    if (why) return refuse(why);
    const seam = ctx.seam ?? defaultSeam;
    const added = seam.registerProject(ctx.registryFile, realpathSync(p.root));
    const project = ctx.registered(realpathSync(p.root));
    if (!project) return refuse('The folder was registered but the service does not serve it.');
    return { ok: true as const, project, added };
  });
}

/** `transcripts.set`: of the machine, so it needs no project. */
export function setTranscripts(
  p: Params<'transcripts.set'>,
  ctx: Pick<WriteContext, 'seam' | 'operator'> & { home: string },
): unknown {
  return guarded(() => (ctx.seam ?? defaultSeam).setTranscriptSettings(ctx.home, p, ctx.operator));
}

export const writeHandlers: {
  [N in Exclude<ProjectWriteCallName, 'projects.add' | 'transcripts.set'>]: (
    p: Params<N>,
    ctx: WriteContext,
  ) => unknown;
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

  'decisions.requestResearch': (p, ctx) =>
    guarded(async () => {
      const seam = ctx.seam ?? defaultSeam;
      const r = seam.requestResearch({
        projectRoot: ctx.projectRoot,
        decisionId: p.decisionId,
        by: ctx.operator,
        ...(p.note === undefined ? {} : { note: p.note }),
      });
      if (!r.ok) return refuse(r.reason);
      // The record is written; telling the planner can only change `plannerNotice`.
      const plannerNotice = await notifyPlanner(ctx, r.record.decisionId, 'research');
      return {
        ok: true as const,
        decisionId: r.record.decisionId,
        requestedAt: r.record.requestedAt,
        plannerNotice,
      };
    }),

  'decisions.requestProposal': (p, ctx) =>
    guarded(async () => {
      const seam = ctx.seam ?? defaultSeam;
      const r = seam.requestProposal({
        projectRoot: ctx.projectRoot,
        decisionId: p.decisionId,
        by: ctx.operator,
        text: p.text,
      });
      if (!r.ok) return refuse(r.reason);
      const { decisionId, requestedAt } = r.record;
      const plannerNotice = await notifyPlanner(ctx, decisionId, 'proposal');
      return { ok: true as const, decisionId, requestedAt, plannerNotice };
    }),

  'decisions.acceptProposal': (p, ctx) =>
    guarded(() => {
      const record = shownRequest(ctx, p);
      const proposal = record?.status === 'proposed' ? record.proposal : undefined;
      if (!record || !proposal) return refuse(GONE);
      const seam = ctx.seam ?? defaultSeam;
      const condition = proposal.kind === 'option' ? proposal.condition : undefined;
      const r = seam.answerDecision({
        projectRoot: ctx.projectRoot,
        decisionId: p.decisionId,
        optionId: proposal.optionId,
        by: ctx.operator,
        rationale: condition ? `${record.text} (condition: ${condition})` : record.text,
        ...(proposal.kind === 'new'
          ? { addOption: { id: proposal.optionId, description: proposal.description } }
          : {}),
      });
      if (!r.ok) return refuse(r.reason);
      seam.clearProposalRecord({ projectRoot: ctx.projectRoot }, p.decisionId);
      return {
        ok: true as const,
        decisionId: r.decisionId,
        chosenOptionId: r.chosenOptionId,
        event: r.event as unknown as Record<string, unknown>,
        ...(r.unblocked === undefined ? {} : { unblocked: r.unblocked }),
      };
    }),

  'decisions.discardProposal': (p, ctx) =>
    guarded(() => {
      if (!shownRequest(ctx, p)) return refuse(GONE);
      const seam = ctx.seam ?? defaultSeam;
      seam.clearProposalRecord({ projectRoot: ctx.projectRoot }, p.decisionId);
      return { ok: true as const, decisionId: p.decisionId };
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
      if (!p.all && !p.session && !p.loadout) return refuse('name a session, or ask for all');
      const seam = ctx.seam ?? defaultSeam;
      const deps = seam.writeDeps({ projectRoot: ctx.projectRoot }, ctx.run);
      if (p.loadout) return { ok: true as const, ...seam.restartLoadout(deps) };
      const r = await seam.restart(deps, p.all ? { all: true } : { session: p.session });
      return { ok: true as const, ...r };
    }),

  'hierarchy.setLoadout': (p, ctx) =>
    guarded(() => {
      const seam = ctx.seam ?? defaultSeam;
      const deps = seam.writeDeps({ projectRoot: ctx.projectRoot }, ctx.run);
      seam.setLoadout(deps, p, ctx.operator);
      return { ok: true as const };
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
        terminalCommand(
          entry.tmuxSession,
          ctx.platform ?? process.platform,
          ctx.tmuxSocket === null
            ? undefined
            : (ctx.tmuxSocket ?? tmuxSocket(process.env, process.getuid?.())),
        ),
      );
    }),
};
