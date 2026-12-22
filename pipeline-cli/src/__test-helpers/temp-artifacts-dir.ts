/**
 * AISDLC-1684: judgment and capability state defaults to the real project's
 * `.ai-sdlc/artifacts`. A test that reaches that default imports this module,
 * which points `ARTIFACTS_DIR` at a temporary directory for its file.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import { removeFixtureDir } from './remove-fixture-dir.js';

let dir: string;
let saved: string | undefined;

beforeAll(() => {
  saved = process.env.ARTIFACTS_DIR;
  dir = mkdtempSync(join(tmpdir(), 'vitest-artifacts-'));
  process.env.ARTIFACTS_DIR = dir;
});

afterAll(() => {
  if (saved === undefined) delete process.env.ARTIFACTS_DIR;
  else process.env.ARTIFACTS_DIR = saved;
  removeFixtureDir(dir);
});
