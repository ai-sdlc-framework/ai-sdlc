import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FakeRunner, fail, ok } from '../__test-helpers/fake-runner.js';
import { removeFixtureDir } from '../__test-helpers/remove-fixture-dir.js';
import { exclusiveHeld, listVerifySlots } from '../runtime/verify-slots.js';
import { EXIT_RETRY, runVerifyCli } from './verify.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) removeFixtureDir(d);
});

function setup(setting: 'manual' | 'automatic', broken?: RegExp) {
  const dir = mkdtempSync(join(tmpdir(), 'cli-verify-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  writeFileSync(join(dir, 'scripts', 'list-coverage-packages.mjs'), '');
  const slotsRoot = join(dir, 'slots');
  const held: Array<{ slots: number; exclusive: boolean }> = [];
  const fr = new FakeRunner()
    .on(broken ?? /^never$/, fail('boom', 1))
    .on(/show-toplevel/, ok(`${dir}\n`))
    .on(/ls-tree/, ok('.ai-sdlc/verification.yaml'))
    .on(/^git show/, ok(`verification:\n  fullRuns: ${setting}\n`))
    .on(/rev-parse HEAD/, ok('head1\n'))
    .on(/merge-base/, ok('mb1\n'))
    .on(/list-coverage-packages/, ok('[]'))
    .on(/diff --name-only/, ok('docs/a.md\n'))
    .on(/^pnpm ls /, ok('[]'))
    .on(/^sh -c/, () => {
      held.push({
        slots: listVerifySlots(slotsRoot).length,
        exclusive: exclusiveHeld(slotsRoot, () => true),
      });
      return ok();
    });
  const lines: string[] = [];
  const run = () =>
    runVerifyCli({
      cwd: dir,
      runner: fr.toRunner(),
      slotsRoot,
      slotDeps: { log: () => {} },
      out: (l) => lines.push(l),
    });
  const shell = () => fr.calls.filter((c) => c.command === 'sh').map((c) => c.args[1]!);
  return { run, shell, held, lines };
}

describe('cli-verify', () => {
  it('takes a verify slot and narrows as the pipeline does (AC10)', async () => {
    const s = setup('manual');
    expect(await s.run()).toBe(0);
    expect(s.shell().some((c) => c.includes('run-gate-tests.mjs --affected-from mb1'))).toBe(true);
    expect(s.shell()).not.toContain('pnpm test');
    expect(s.held[0]!.exclusive).toBe(false);
  });

  it('runs the configured commands unchanged under automatic', async () => {
    const s = setup('automatic');
    expect(await s.run()).toBe(0);
    expect(s.shell()).toEqual(['pnpm build', 'pnpm test', 'pnpm lint', 'pnpm format:check']);
    expect(s.held[0]!.exclusive).toBe(true);
  });

  it('exits 1 on a red command and 75 when nothing could run', async () => {
    const red = setup('automatic', /pnpm lint/);
    expect(await red.run()).toBe(1);
    expect(red.lines.join('\n')).toContain('pnpm lint');
    const none = setup('manual', /merge-base/);
    expect(await none.run()).toBe(EXIT_RETRY);
    expect(none.shell()).toEqual([]);
  });
});
