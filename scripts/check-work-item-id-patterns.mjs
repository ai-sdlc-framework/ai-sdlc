#!/usr/bin/env node
/**
 * AISDLC-1877 (RFC-0065 OQ-1): fail on a task-id pattern written outside the work-item id parser.
 * Existing exceptions are listed by file and line text in work-item-id-pattern-exceptions.json,
 * which only shrinks: an entry that no longer matches fails, and so does an entry that
 * origin/main does not have.
 *
 * Usage: node scripts/check-work-item-id-patterns.mjs [--root <dir>]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const EXCEPTIONS_PATH = 'scripts/work-item-id-pattern-exceptions.json';
const SCAN_ROOTS = [
  'pipeline-cli/src',
  'ai-sdlc-plugin/hooks',
  'ai-sdlc-plugin/mcp-server/src',
  'orchestrator/src',
  'dogfood/src',
  'scripts',
];
const PARSER_FILES = [
  'pipeline-cli/src/dispatch/work-item-id.ts',
  'ai-sdlc-plugin/hooks/hierarchy/work-item-id.ts',
  'scripts/check-work-item-id-patterns.mjs',
];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '__tests__', '__fixtures__']);
// A letter class (or this repository's prefix) followed by "-<digits>" in regex source.
const SHAPE = /(?:\[(?:A-Z|a-z)[^\]\n]*\]|aisdlc|AISDLC)[^\n]{0,60}?-\(?(?:\\{1,2}d|\[0-9\])/;
const COMMENT = /^(?:\/\/|\/\*|\*)/;

function* sources(root, rel) {
  if (!existsSync(join(root, rel))) return;
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* sources(root, child);
    } else if (/\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(test|d)\./.test(entry.name)) {
      yield child;
    }
  }
}

/** `{ file: [trimmed lines that hold a pattern] }`. */
export function findPatterns(root) {
  const found = {};
  for (const top of SCAN_ROOTS) {
    for (const file of sources(root, top)) {
      if (PARSER_FILES.includes(file)) continue;
      const lines = readFileSync(join(root, file), 'utf8')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => !COMMENT.test(l) && SHAPE.test(l));
      if (lines.length > 0) found[file] = lines;
    }
  }
  return found;
}

function entries(map) {
  return Object.entries(map).flatMap(([file, lines]) => lines.map((line) => `${file}: ${line}`));
}

/** Entries of `a` not matched one-for-one by an entry of `b`. */
function minus(a, b) {
  const left = [...b];
  return a.filter((x) => {
    const i = left.indexOf(x);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
}

function baseExceptions(root) {
  try {
    const text = execFileSync('git', ['show', `origin/main:${EXCEPTIONS_PATH}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return JSON.parse(text);
  } catch {
    return undefined; // no base ref, or the list is new
  }
}

export function check(root, base = baseExceptions(root)) {
  const path = join(root, EXCEPTIONS_PATH);
  const listed = entries(existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {});
  const found = entries(findPatterns(root));
  return {
    added: minus(found, listed),
    stale: minus(listed, found),
    grown: base ? minus(listed, entries(base)) : [],
  };
}

function main(argv) {
  const i = argv.indexOf('--root');
  const root = resolve(i >= 0 ? argv[i + 1] : join(fileURLToPath(import.meta.url), '../..'));
  const { added, stale, grown } = check(root);
  const report = (title, list) => {
    if (list.length > 0) console.error(`[work-item-id] FAIL: ${title}\n  ${list.join('\n  ')}`);
  };
  report('task-id pattern outside pipeline-cli/src/dispatch/work-item-id.ts:', added);
  report(`stale entries, remove them from ${EXCEPTIONS_PATH}:`, stale);
  report(`${EXCEPTIONS_PATH} only shrinks; new entries:`, grown);
  if (added.length + stale.length + grown.length > 0) return 1;
  console.log('[work-item-id] OK');
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
