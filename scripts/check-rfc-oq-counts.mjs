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
 * Usage:
 *   node scripts/check-rfc-oq-counts.mjs [--rfcs-dir <path>] [--print]
 *   --print writes the current counts as JSON to stdout (how the file is produced).
 */
import { readFileSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_RFCS_DIR = resolve(__dirname, '..', 'spec', 'rfcs');
export const COUNTS_FILE = 'open-question-counts.json';

async function loadFinder() {
  const p = resolve(__dirname, '..', 'pipeline-cli', 'dist', 'dor', 'upstream-oq-gate.js');
  if (!existsSync(p)) {
    throw new Error(`${p} is missing; run \`pnpm build\` before \`pnpm rfc:check\``);
  }
  return (await import(pathToFileURL(p).href)).findUnresolvedOqs;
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

export function loadRecorded(rfcsDir) {
  return JSON.parse(readFileSync(join(rfcsDir, COUNTS_FILE), 'utf8'));
}

async function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--rfcs-dir');
  const rfcsDir = i >= 0 ? resolve(argv[i + 1]) : DEFAULT_RFCS_DIR;
  const finder = await loadFinder();
  const actual = computeCounts(rfcsDir, finder);
  if (argv.includes('--print')) {
    process.stdout.write(JSON.stringify(actual, null, 2) + '\n');
    return;
  }
  const problems = compareCounts(loadRecorded(rfcsDir), actual);
  if (problems.length > 0) {
    process.stderr.write(
      `rfc open-question counts out of date (update spec/rfcs/${COUNTS_FILE} in the same PR):\n` +
        problems.map((p) => `  ${p}\n`).join(''),
    );
    process.exit(1);
  }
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
