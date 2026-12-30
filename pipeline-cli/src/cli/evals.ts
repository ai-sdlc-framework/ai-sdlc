/**
 * `cli-evals` (RFC-0055): validate the case corpus, grade a finished run, summarize a run
 * against a baseline and select the cases a change touches. No model, no network.
 *
 * Exit codes: 0 ok, 1 failed, 2 usage.
 *
 * @module cli/evals
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { gitEnv } from '@ai-sdlc/reference/log';
import { load } from 'js-yaml';

import { loadCases, selectSubset, tagQuarantined } from '../evals/case.js';
import type { RunRecord } from '../evals/graders.js';
import {
  COMMIT_RE,
  earlierRuns,
  findQuarantined,
  gradeRun,
  readRun,
  summarize,
  writeResult,
  writeSummary,
  type ChangedBetween,
} from '../evals/results.js';

export const USAGE = `usage: cli-evals validate
       cli-evals grade --run <run-id> --record <run-record.json>
       cli-evals summarize --run <run-id> [--baseline <run-id>]
       cli-evals select --subset-for <path> [<path> ...]
options: [--cases-dir <dir>] [--results-dir <dir>]`;

export interface EvalsDeps {
  cwd?: string;
  out?: (line: string) => void;
  err?: (line: string) => void;
  changedBetween?: ChangedBetween;
}

/** Options and their values; `--subset-for` takes every following non-option. */
function parseArgs(argv: readonly string[]): Map<string, string[]> | string {
  const known = ['--run', '--record', '--baseline', '--subset-for', '--cases-dir', '--results-dir'];
  const out = new Map<string, string[]>();
  let current: string | undefined;
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      if (!known.includes(arg)) return `unknown argument: ${arg}`;
      current = arg;
      out.set(arg, out.get(arg) ?? []);
    } else if (!current) {
      return `unknown argument: ${arg}`;
    } else {
      out.get(current)!.push(...(current === '--subset-for' ? arg.split(',') : [arg]));
    }
  }
  for (const [name, values] of out) {
    if (values.length === 0) return `${name} needs a value`;
  }
  return out;
}

const RECORD_FIELDS: Record<string, (v: unknown) => boolean> = {
  caseId: (v) => typeof v === 'string',
  commit: (v) => typeof v === 'string' && COMMIT_RE.test(v),
  startedAt: (v) => typeof v === 'string',
  verifications: (v) => typeof v === 'object' && v !== null,
  changedFiles: Array.isArray,
  hookLog: Array.isArray,
  reviews: Array.isArray,
  taskFile: (v) => {
    const t = v as { path?: unknown; content?: unknown } | null | undefined;
    return typeof t?.path === 'string' && typeof t.content === 'string';
  },
};

function readRecord(file: string): RunRecord {
  const doc = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null;
  const bad = Object.entries(RECORD_FIELDS)
    .filter(([name, ok]) => !ok(doc?.[name]))
    .map(([name]) => name);
  if (bad.length) throw new Error(`invalid run record, bad field(s): ${bad.join(', ')}`);
  return doc as unknown as RunRecord;
}

function fileBudget(root: string): number | undefined {
  let raw: string;
  try {
    raw = readFileSync(path.join(root, '.ai-sdlc', 'agent-role.yaml'), 'utf8');
  } catch {
    return undefined;
  }
  const doc = load(raw) as { spec?: { constraints?: { maxFilesPerChange?: unknown } } } | null;
  const n = doc?.spec?.constraints?.maxFilesPerChange;
  return typeof n === 'number' ? n : undefined;
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    env: gitEnv(process.env),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

export function runEvalsCli(
  argv: readonly string[] = process.argv.slice(2),
  deps: EvalsDeps = {},
): number {
  const out = deps.out ?? ((l: string) => console.log(l));
  const err = deps.err ?? ((l: string) => console.error(l));
  const usage = (why: string): number => {
    err(`[cli-evals] ${why}\n${USAGE}`);
    return 2;
  };
  const [command, ...rest] = argv;
  const args = parseArgs(rest);
  if (typeof args === 'string') return usage(args);
  const one = (name: string): string | undefined => args.get(name)?.[0];

  try {
    const cwd = deps.cwd ?? process.cwd();
    let root = cwd;
    try {
      root = git(cwd, ['rev-parse', '--show-toplevel']).trim() || cwd;
    } catch {
      // Not a git checkout: paths resolve from the working directory.
    }
    const casesDir = path.resolve(cwd, one('--cases-dir') ?? path.join(root, 'evals', 'cases'));
    const resultsDir = path.resolve(
      cwd,
      one('--results-dir') ?? path.join(root, 'evals', 'results'),
    );

    if (command === 'validate') {
      out(`[cli-evals] ${loadCases(casesDir).length} case(s) valid`);
      return 0;
    }
    if (command === 'select') {
      const changed = args.get('--subset-for');
      if (!changed) return usage('select needs --subset-for');
      for (const c of selectSubset(loadCases(casesDir), changed)) out(c.id);
      return 0;
    }
    const runId = one('--run');
    if (command === 'grade') {
      const record = one('--record');
      if (!runId || !record) return usage('grade needs --run and --record');
      const run = readRecord(path.resolve(cwd, record));
      const evalCase = loadCases(casesDir).find((c) => c.id === run.caseId);
      if (!evalCase) throw new Error(`unknown case: ${run.caseId}`);
      const result = gradeRun(runId, run, { evalCase, fileBudget: fileBudget(root) });
      writeResult(resultsDir, result);
      for (const g of result.graders) out(`${g.status} ${g.grader}: ${g.detail}`);
      return result.passed ? 0 : 1;
    }
    if (command === 'summarize') {
      if (!runId) return usage('summarize needs --run');
      const current = readRun(resultsDir, runId);
      const baselineId = one('--baseline');
      const baseline = baselineId ? readRun(resultsDir, baselineId) : null;
      const changedBetween: ChangedBetween =
        deps.changedBetween ??
        ((from, to) => {
          try {
            // A rename must list its old path too: a file moved out of an agent-shaping directory.
            const diff = git(root, ['diff', '--name-only', '--no-renames', from, to, '--']);
            return diff.split('\n').filter(Boolean);
          } catch {
            return null;
          }
        });
      const cases = loadCases(casesDir);
      const found = findQuarantined(current, earlierRuns(resultsDir, current), changedBetween);
      for (const c of cases) if (found.includes(c.id)) tagQuarantined(c);
      const tagged = cases.filter((c) => c.tags.includes('quarantined')).map((c) => c.id);
      const summary = summarize(current, baseline, [...found, ...tagged]);
      writeSummary(resultsDir, summary);
      out(JSON.stringify(summary, null, 2));
      return 0;
    }
    return usage(command ? `unknown command: ${command}` : 'no command');
  } catch (e) {
    err(`[cli-evals] ${(e as Error).message}`);
    return 1;
  }
}
