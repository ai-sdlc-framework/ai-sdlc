#!/usr/bin/env node
/**
 * check-rfc-oq-counts.mjs (AISDLC-1580): fail when `spec/rfcs/open-question-counts.json`
 * and the RFCs disagree about how many unresolved Open Questions each RFC has.
 *
 * The record lives under `spec/rfcs/` so a walkthrough updates it in its own
 * docs-only PR. It is counted with the same finder as the DoR gate
 * (`findUnresolvedOqs`, imported from the built `pipeline-cli/dist`; `pnpm build`
 * runs before `pnpm rfc:check` in CI and in the main-health monitor).
 *
 * AISDLC-1700: it also fails when an unresolved question has no record in the
 * Decision Catalog, in any state. `spec/rfcs/open-question-record-baseline.json`
 * lists the questions that had none when the check landed; it may only shrink
 * (compared with `--base-ref`, default origin/main).
 *
 * Usage:
 *   node scripts/check-rfc-oq-counts.mjs [--rfcs-dir <path>] [--work-dir <path>]
 *     [--base-ref <ref>] [--print]
 *   --print writes the current counts as JSON to stdout (how the file is produced).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_RFCS_DIR = resolve(__dirname, '..', 'spec', 'rfcs');
export const COUNTS_FILE = 'open-question-counts.json';
export const RECORD_BASELINE_FILE = 'open-question-record-baseline.json';

async function loadDist(module) {
  const p = resolve(__dirname, '..', 'pipeline-cli', 'dist', ...module.split('/'));
  if (!existsSync(p)) {
    throw new Error(`${p} is missing; run \`pnpm build\` before \`pnpm rfc:check\``);
  }
  return import(pathToFileURL(p).href);
}

/** Per-file unresolved counts of every RFC with at least one. */
export function computeCounts(rfcsDir, findUnresolvedOqs) {
  const out = {};
  for (const f of readdirSync(rfcsDir)
    .filter((x) => x.endsWith('.md'))
    .sort()) {
    const n = findUnresolvedOqs(readFileSync(join(rfcsDir, f), 'utf8')).length;
    if (n > 0) out[f] = n;
  }
  return out;
}

/** Returns one message per disagreement, each naming the RFC file and both counts. */
export function compareCounts(recorded, actual) {
  const problems = [];
  for (const f of [...new Set([...Object.keys(recorded), ...Object.keys(actual)])].sort()) {
    const rec = recorded[f] ?? 0;
    const act = actual[f] ?? 0;
    if (rec === act) continue;
    const how = !(f in recorded)
      ? 'missing from the file'
      : !(f in actual)
        ? 'listed in the file but has no open questions'
        : 'count differs';
    problems.push(`${f}: ${COUNTS_FILE} records ${rec}, the RFC has ${act} open (${how})`);
  }
  return problems;
}

/** Unresolved questions with no record, as `{ file, rfcId, id, line }`. */
export function findMissingRecords(rfcsDir, findUnrecordedOqs, decisions) {
  const out = [];
  for (const file of readdirSync(rfcsDir).sort()) {
    const rfcId = file.match(/^(RFC-\d{4}).*\.md$/)?.[1];
    if (!rfcId) continue;
    const content = readFileSync(join(rfcsDir, file), 'utf8');
    for (const q of findUnrecordedOqs(content, rfcId, decisions)) {
      out.push({ file, rfcId, id: q.id, line: q.line });
    }
  }
  return out;
}

/** Baseline entries (`{ "RFC-NNNN": ["1", ...] }`) as `RFC-NNNN OQ-1` keys. */
const baselineKeys = (baseline) =>
  Object.entries(baseline).flatMap(([rfcId, ids]) => ids.map((id) => `${rfcId} OQ-${id}`));

/** One message per question without a record, and per entry the baseline gained. */
export function compareRecords(missing, baseline, previousBaseline) {
  const allowed = new Set(baselineKeys(baseline));
  const problems = missing
    .filter((m) => !allowed.has(`${m.rfcId} OQ-${m.id}`))
    .map(
      (m) =>
        `spec/rfcs/${m.file}:${m.line}: OQ-${m.id} has no decision record; run: ` +
        `node pipeline-cli/bin/cli-decisions.mjs open-rfc-questions ${m.rfcId}`,
    );
  if (previousBaseline !== null) {
    const before = new Set(baselineKeys(previousBaseline));
    for (const key of allowed) {
      if (!before.has(key)) {
        problems.push(`${RECORD_BASELINE_FILE} grew by ${key}; it may only shrink`);
      }
    }
  }
  return problems;
}

function loadRecordBaseline(rfcsDir) {
  const p = join(rfcsDir, RECORD_BASELINE_FILE);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
}

/** The baseline as committed at `ref`, or null when the ref or the file is absent. */
function loadRecordBaselineAtRef(rfcsDir, ref) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')),
  );
  try {
    return JSON.parse(
      execFileSync('git', ['-C', rfcsDir, 'show', `${ref}:./${RECORD_BASELINE_FILE}`], {
        env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch {
    return null;
  }
}

export function loadRecorded(rfcsDir) {
  return JSON.parse(readFileSync(join(rfcsDir, COUNTS_FILE), 'utf8'));
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const rfcsDir = resolve(flag('--rfcs-dir') ?? DEFAULT_RFCS_DIR);
  const workDir = resolve(flag('--work-dir') ?? join(rfcsDir, '..', '..'));
  const { findUnresolvedOqs } = await loadDist('dor/upstream-oq-gate.js');
  const actual = computeCounts(rfcsDir, findUnresolvedOqs);
  if (argv.includes('--print')) {
    process.stdout.write(JSON.stringify(actual, null, 2) + '\n');
    return;
  }
  const lines = (problems) => problems.map((p) => `  ${p}\n`).join('');
  const countProblems = compareCounts(loadRecorded(rfcsDir), actual);
  if (countProblems.length > 0) {
    process.stderr.write(
      `rfc open-question counts out of date (update spec/rfcs/${COUNTS_FILE} in the same PR):\n` +
        lines(countProblems),
    );
  }
  const { findUnrecordedOqs } = await loadDist('decisions/rfc-oq-records.js');
  const { listDecisions } = await loadDist('decisions/projection.js');
  const recordProblems = compareRecords(
    findMissingRecords(rfcsDir, findUnrecordedOqs, listDecisions({ workDir }).decisions),
    loadRecordBaseline(rfcsDir),
    loadRecordBaselineAtRef(rfcsDir, flag('--base-ref') ?? 'origin/main'),
  );
  if (recordProblems.length > 0) {
    process.stderr.write(`rfc open questions without a decision record:\n${lines(recordProblems)}`);
  }
  if (countProblems.length + recordProblems.length > 0) process.exit(1);
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main().catch((e) => {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  });
}
