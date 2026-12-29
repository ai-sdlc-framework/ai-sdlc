/**
 * The facts of a decision draft, generated from their sources (AISDLC-1752).
 *
 * The author names what to look up (`pr:4021`, `task:AISDLC-1733`, ...); each item is read at its
 * source and yields one plain sentence and one ledger entry with the same values. An item whose
 * source cannot be read is a failure: nothing is guessed.
 *
 * @module decisions/evidence-facts
 */

import { readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { load as loadYaml } from 'js-yaml';

import { DEFAULT_BOARD_DIR } from '../dispatch/board-dir.js';
import { BOARD_SUBDIRS } from '../dispatch/types.js';
import type { CommandRunner } from '../hierarchy/types.js';
import { projectDecision } from './projection.js';
import { WORK_ITEM_ID_SOURCE } from '../dispatch/work-item-id.js';

export const FACT_ITEM_KINDS = ['pr', 'task', 'dec', 'file', 'board', 'run'] as const;

export interface FactsOptions {
  /** Where the backlog, catalog, files and dispatch board are read, and `gh` runs. */
  repoRoot: string;
  /** Runs `gh`. */
  runner: CommandRunner;
  now: () => Date;
}

export interface FactEntry {
  id: string;
  kind: 'fact';
  claim: string;
  status: 'checked';
  source:
    | { command: string; output: string; ranAt: string }
    | { file: string; line: number; quote: string };
}

export interface FactsResult {
  entries: FactEntry[];
  /** One per item that could not be read, naming it. */
  failures: { item: string; reason: string }[];
}

type Fact = Pick<FactEntry, 'claim' | 'source'>;

const GH_TIMEOUT_MS = 30_000;
const PR_FIELDS = 'number,title,state,isDraft,createdAt,closedAt,mergedAt';
const RUN_FIELDS =
  'databaseId,workflowName,displayTitle,headBranch,status,conclusion,createdAt,updatedAt';
const TASK_ID = new RegExp(`^${WORK_ITEM_ID_SOURCE}$`);

const oneLine = (text: unknown): string => String(text).replace(/\s+/g, ' ').trim();

/** `2026-12-25 00:31:07 UTC`; throws on anything that is not a time. */
function utc(value: unknown): string {
  const at = typeof value === 'string' ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime())) throw new Error(`not a time: ${JSON.stringify(value)}`);
  return `${at.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

function text(data: Record<string, unknown>, field: string): string {
  const value = data[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`the source gave no ${field}`);
  }
  return oneLine(value);
}

function ghJson(args: string[], opts: FactsOptions): Record<string, unknown> {
  const r = opts.runner('gh', args, { cwd: opts.repoRoot, timeoutMs: GH_TIMEOUT_MS });
  if (r.status !== 0) {
    throw new Error(`gh failed: ${oneLine(r.stderr) || `exit ${String(r.status)}`}`);
  }
  const data: unknown = JSON.parse(r.stdout);
  if (typeof data !== 'object' || data === null) throw new Error('gh returned no object');
  return data as Record<string, unknown>;
}

function commandFact(claim: string, command: string, output: unknown, opts: FactsOptions): Fact {
  return {
    claim,
    source: { command, output: JSON.stringify(output), ranAt: opts.now().toISOString() },
  };
}

function prFact(id: string, opts: FactsOptions): Fact {
  if (!/^\d+$/.test(id)) throw new Error('give the pull request number');
  const data = ghJson(['pr', 'view', id, '--json', PR_FIELDS], opts);
  const state = text(data, 'state');
  const what = `PR #${id} ("${text(data, 'title')}")`;
  let claim: string;
  if (state === 'MERGED') {
    claim = `${what} merged on ${utc(data.mergedAt)}.`;
  } else if (state === 'CLOSED') {
    claim = `${what} is not merged: it was closed on ${utc(data.closedAt)}.`;
  } else if (state === 'OPEN') {
    const draft = data.isDraft === true ? 'an open draft' : 'open';
    claim = `${what} is not merged: it is ${draft}, created on ${utc(data.createdAt)}.`;
  } else {
    throw new Error(`unknown pull request state ${state}`);
  }
  return commandFact(claim, `gh pr view ${id} --json ${PR_FIELDS}`, data, opts);
}

function runFact(id: string, opts: FactsOptions): Fact {
  if (!/^\d+$/.test(id)) throw new Error('give the workflow run id');
  const data = ghJson(['run', 'view', id, '--json', RUN_FIELDS], opts);
  const status = text(data, 'status');
  const state =
    status === 'completed'
      ? `completed with ${text(data, 'conclusion')}, last updated ${utc(data.updatedAt)}`
      : `is ${status} and has no conclusion`;
  const claim = `Run ${id} of ${text(data, 'workflowName')} ("${text(data, 'displayTitle')}", branch ${text(data, 'headBranch')}), created ${utc(data.createdAt)}, ${state}.`;
  return commandFact(claim, `gh run view ${id} --json ${RUN_FIELDS}`, data, opts);
}

/** Repo-relative paths of the task's files; a folder that cannot be read throws. */
function taskFiles(id: string, root: string): string[] {
  const prefix = `${id.toLowerCase()} - `;
  return ['backlog/tasks', 'backlog/completed'].flatMap((folder) =>
    readdirSync(join(root, folder))
      .filter((name) => name.toLowerCase().startsWith(prefix))
      .map((name) => `${folder}/${name}`),
  );
}

function taskFact(id: string, opts: FactsOptions): Fact {
  if (!TASK_ID.test(id)) throw new Error('give a task id such as AISDLC-1');
  const files = taskFiles(id, opts.repoRoot);
  const [file] = files;
  if (file === undefined) throw new Error('no task file in backlog/tasks or backlog/completed');
  if (files.length > 1) throw new Error(`more than one task file: ${files.join(', ')}`);
  const body = readFileSync(join(opts.repoRoot, file), 'utf8').replace(/\r\n?/g, '\n');
  const front = /^---\n([\s\S]*?)\n---/.exec(body)?.[1];
  if (front === undefined) throw new Error(`${file} has no frontmatter`);
  const data = loadYaml(front) as Record<string, unknown>;
  const title = text(data, 'title');
  const status = text(data, 'status');
  const folder = file.slice(0, file.lastIndexOf('/'));
  return commandFact(
    `Task ${id} ("${title}") has status ${status} and sits in ${folder}.`,
    `cat '${file}'`,
    { title, status, folder },
    opts,
  );
}

function decFact(id: string, opts: FactsOptions): Fact {
  const decision = projectDecision(id, { workDir: opts.repoRoot });
  if (!decision) throw new Error('no such decision in the catalog');
  const { lifecycle, answeredOptionId, answeredBy, answeredAt } = decision.status;
  const summary = oneLine(decision.spec.summary);
  const options = decision.spec.options.map((o) => o.id);
  const answer = answeredOptionId
    ? `: option ${answeredOptionId} was chosen by ${answeredBy ?? 'an unnamed answerer'} on ${utc(answeredAt)}`
    : ' and has no answer';
  const offers = options.length > 0 ? ` Its options are ${options.join(', ')}.` : '';
  return commandFact(
    `${id} ("${summary}") is ${lifecycle}${answer}.${offers}`,
    `node pipeline-cli/bin/cli-decisions.mjs show ${id}`,
    { summary, lifecycle, options, answeredOptionId, answeredBy, answeredAt },
    opts,
  );
}

function fileFact(spec: string, opts: FactsOptions): Fact {
  const hash = spec.indexOf('#');
  const path = spec.slice(0, hash);
  const wanted = spec.slice(hash + 1);
  if (hash < 1 || wanted.trim() === '') throw new Error('give file:<path>#<text in one line>');
  const rel = relative(opts.repoRoot, resolve(opts.repoRoot, path));
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('the path leaves the repository');
  const lines = readFileSync(join(opts.repoRoot, rel), 'utf8').split(/\r\n?|\n/);
  const found = lines.flatMap((l, i) => (l.includes(wanted) ? [i + 1] : []));
  const [line] = found;
  if (line === undefined) throw new Error(`no line of ${rel} contains the text`);
  if (found.length > 1) {
    throw new Error(`the text is on lines ${found.join(', ')} of ${rel}; give a longer text`);
  }
  const quote = (lines[line - 1] as string).trim();
  return {
    claim: `${rel} line ${line} reads "${quote}".`,
    source: { file: rel, line, quote },
  };
}

function boardFact(id: string, opts: FactsOptions): Fact {
  if (!TASK_ID.test(id)) throw new Error('give a task id such as AISDLC-1');
  const board = join(opts.repoRoot, DEFAULT_BOARD_DIR);
  readdirSync(board); // no board at all is unreadable, not "nowhere"
  const found: { folder: string; files: string[] }[] = [];
  for (const folder of BOARD_SUBDIRS) {
    let names: string[];
    try {
      names = readdirSync(join(board, folder));
    } catch (e) {
      // A folder nothing was ever moved into does not exist yet.
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw e;
    }
    const files = names.filter((n) => n.startsWith(`${id}.`)).sort();
    if (files.length > 0) found.push({ folder, files });
  }
  if (found.length === 0 && taskFiles(id, opts.repoRoot).length === 0) {
    throw new Error('not on the dispatch board and no such task in the backlog');
  }
  const at = opts.now();
  const where =
    found.length === 0
      ? 'is in no folder of the dispatch board'
      : `sits on the dispatch board in ${found.map((f) => `${f.folder} (${f.files.join(', ')})`).join(' and ')}`;
  return commandFact(
    `At ${utc(at.toISOString())}, ${id} ${where}.`,
    `ls ${DEFAULT_BOARD_DIR}/*/${id}.*`,
    found,
    { ...opts, now: () => at },
  );
}

const READERS: Record<(typeof FACT_ITEM_KINDS)[number], (id: string, o: FactsOptions) => Fact> = {
  pr: prFact,
  task: taskFact,
  dec: decFact,
  file: fileFact,
  board: boardFact,
  run: runFact,
};

/** Read every item; entry ids are `g1`, `g2`, ... in the order of the items. */
export function collectFacts(items: string[], opts: FactsOptions): FactsResult {
  const result: FactsResult = { entries: [], failures: [] };
  items.forEach((item, i) => {
    const colon = item.indexOf(':');
    const kind = FACT_ITEM_KINDS.find((k) => k === item.slice(0, colon));
    try {
      if (!kind) throw new Error(`unknown item kind; use ${FACT_ITEM_KINDS.join(', ')}`);
      const fact = READERS[kind](item.slice(colon + 1), opts);
      result.entries.push({ id: `g${i + 1}`, kind: 'fact', status: 'checked', ...fact });
    } catch (e) {
      result.failures.push({ item, reason: oneLine((e as Error).message) });
    }
  });
  return result;
}

/** The `facts.md` block pasted into the draft's Evidence step. */
export function formatFactsBlock(entries: FactEntry[]): string {
  return `${entries.map((e) => `- ${e.claim}`).join('\n')}\n`;
}
