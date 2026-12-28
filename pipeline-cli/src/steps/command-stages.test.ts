import { describe, expect, it } from 'vitest';

import { commandStages, type Scripts } from './command-stages.js';

const input = (root: Scripts, pkg: Scripts = {}) => ({
  packages: new Map([
    ['', root],
    ['pkg', pkg],
  ]),
  exec: 'pnpm exec',
});

describe('commandStages', () => {
  it('runs each stage of a chained script, nested ones too, without bailing', () => {
    const root = {
      test: 'pnpm -r test && pnpm test:gates && pnpm rfc:check',
      'test:gates': 'node gates.mjs',
      'rfc:check': 'node a.mjs && node b.mjs',
      lint: 'eslint . && node clock.mjs',
      build: 'pnpm -r build',
    };
    expect(commandStages('pnpm test', input(root))).toEqual([
      'pnpm -r --no-bail test',
      'pnpm test:gates',
      'node a.mjs',
      'node b.mjs',
    ]);
    expect(commandStages('pnpm lint', input(root))).toEqual([
      'pnpm exec eslint .',
      'node clock.mjs',
    ]);
    expect(commandStages('pnpm run build', input(root))).toEqual(['pnpm -r --no-bail build']);
  });

  it('is not stopped by a package script that only sequences with `;`', () => {
    const pkg = { test: "node --test | tee out.txt; awk '{print}' out.txt" };
    expect(commandStages('pnpm test', input({ test: 'pnpm -r test && node g.mjs' }, pkg))).toEqual([
      'pnpm -r --no-bail test',
      'node g.mjs',
    ]);
  });

  it('keeps a command with one stage as it is', () => {
    expect(commandStages('sh format.sh', input({}))).toEqual(['sh format.sh']);
    expect(commandStages('pnpm format:check', input({ 'format:check': 'prettier -c .' }))).toEqual([
      'pnpm format:check',
    ]);
    expect(commandStages('pnpm --filter ./pkg test', input({}, { test: 'vitest run' }))).toEqual([
      'pnpm --filter ./pkg test',
    ]);
  });

  it('gives up where a stage would stay hidden or a split would change the command', () => {
    const chained = { build: 'tsc && vite build', test: 'tsc && vitest run' };
    expect(commandStages('pnpm -r build', input({}, chained))).toBeUndefined();
    expect(commandStages('pnpm --filter ./pkg test', input({}, chained))).toBeUndefined();
    for (const command of ['cd x && make', 'a && b | c', 'a; b', 'a || b', 'x "a && b" && c']) {
      expect(commandStages(command, input({}))).toBeUndefined();
    }
    expect(commandStages('pnpm a', input({ a: 'pnpm a && x' }))).toBeUndefined();
  });
});
