#!/usr/bin/env node
/**
 * Decides whether a PR starts the sandbox self-test for one package
 * (AISDLC-1296, AISDLC-1988). Reads the PR's changed paths from stdin and
 * prints `run=true` or `run=false` for the package in argv[2].
 *
 * A change to the sandbox code, its configuration or the dependency manifests
 * starts both packages. A changed test file that starts a process or sets an
 * execute mode bit starts its own package: the sandbox mounts its writable
 * paths `noexec`, so such a test can fail there and nowhere else.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ALL_PACKAGES_RE =
  /^(pipeline-cli\/src\/pipeline\/sandbox-|\.ai-sdlc\/untrusted-pr-gate\.yaml$|pnpm-lock\.yaml$|package\.json$)/;

const TEST_FILE_RE = /^(orchestrator|pipeline-cli)\/.+\.(test|spec)\.[cm]?[jt]sx?$/;

const CHILD_PROCESS = String.raw`['"](?:node:)?(?:child_process|execa)['"]`;
/** A value import, `require` or dynamic import; `import type` starts nothing. */
const SPAWN_IMPORT_RE = new RegExp(
  String.raw`(?:^\s*import\s+(?!type\s)[^;'"]*?from\s+|\brequire\(\s*|\bimport\(\s*)` +
    CHILD_PROCESS,
  'm',
);
const MOCKED_RE = new RegExp(String.raw`\bvi\.mock\(\s*` + CHILD_PROCESS);

/** An octal mode with an execute bit for the owner, group or others. */
const EXEC_OCTAL = String.raw`0o[0-7]?(?:[1357][0-7]{2}|[0-7][1357][0-7]|[0-7]{2}[1357])\b`;
const EXEC_MODE_RE = new RegExp(
  String.raw`(?:\bmode:\s*|\bchmod(?:Sync)?\([^;]*?,\s*)${EXEC_OCTAL}|\bchmod\s+(?:[ugoa]*\+[rw]*x|[0-7]?[1357][0-7]{2}\b)`,
);

export function startsProcess(source) {
  if (EXEC_MODE_RE.test(source)) return true;
  // A fully mocked child_process starts nothing; `importActual` may.
  if (MOCKED_RE.test(source) && !source.includes('importActual')) return false;
  return SPAWN_IMPORT_RE.test(source);
}

/** `read` returns a changed file's text, or undefined when the PR deleted it. */
export function shouldRun(changed, pkg, read) {
  return changed.some((path) => {
    if (ALL_PACKAGES_RE.test(path)) return true;
    if (TEST_FILE_RE.exec(path)?.[1] !== pkg) return false;
    const source = read(path);
    return source !== undefined && startsProcess(source);
  });
}

function readIfPresent(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pkg = process.argv[2];
  if (!pkg) {
    console.error('usage: sandbox-self-test-trigger.mjs <package>  (changed paths on stdin)');
    process.exit(2);
  }
  const changed = readFileSync(0, 'utf8').split('\n').filter(Boolean);
  console.log(`run=${String(shouldRun(changed, pkg, readIfPresent))}`);
}
