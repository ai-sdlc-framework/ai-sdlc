import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  packagesToCover,
  relatedFilesByPackage,
  coverageArgs,
  main,
  gitSafeEnv,
  sessionScrubbedEnv,
  GIT_REPO_ENV_VARS,
  gateFacts,
  passMismatch,
  writePass,
  SLOT_WAIT_MS,
} from './pre-push-patch-coverage.mjs';
import { formatLineRanges } from './check-pr-patch-coverage.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const pkgs = {
  'pipeline-cli': { scripts: { 'test:coverage': 'x' } },
  'vscode-hierarchy': { scripts: { 'test:coverage': 'x' } },
  'no-cov': { scripts: {} },
};
const readPkg = (d) => pkgs[d] ?? null;

/** A slot module that always has a free slot: tests never take a real one. */
const freeSlots = async () => ({
  verifySlotsRoot: () => '/host',
  acquireVerifySlot: async () => ({ workers: 4, release() {} }),
});

describe('packagesToCover', () => {
  it('maps code files to their package only', () => {
    assert.deepEqual(
      packagesToCover(['pipeline-cli/src/a.ts', 'pipeline-cli/src/b.ts', 'docs/x.md'], readPkg),
      ['pipeline-cli'],
    );
  });
  it('ignores test-only, docs-only and packages without coverage', () => {
    assert.deepEqual(packagesToCover(['pipeline-cli/src/a.test.ts', 'README.md'], readPkg), []);
    assert.deepEqual(packagesToCover(['no-cov/src/a.ts'], readPkg), []);
    assert.deepEqual(packagesToCover(['unknown/src/a.ts'], readPkg), []);
  });
  it('finds nested package dirs and multiple packages sorted', () => {
    assert.deepEqual(
      packagesToCover(['vscode-hierarchy/src/clock.ts', 'pipeline-cli/src/deep/x.ts'], readPkg),
      ['pipeline-cli', 'vscode-hierarchy'],
    );
  });
  it('maps the hierarchy hooks module to the mods package that covers it', () => {
    const mods = { ...pkgs, 'ai-sdlc-plugin/mods': { scripts: { 'test:coverage': 'x' } } };
    const read = (d) => mods[d] ?? null;
    assert.deepEqual(packagesToCover(['ai-sdlc-plugin/hooks/hierarchy/executor.ts'], read), [
      'ai-sdlc-plugin/mods',
    ]);
    assert.deepEqual(packagesToCover(['ai-sdlc-plugin/hooks/hierarchy/executor.ts'], readPkg), []);
  });
  it('default reader resolves real workspace packages', () => {
    assert.deepEqual(packagesToCover(['ai-sdlc-plugin/hooks/hierarchy/executor.ts']), [
      'ai-sdlc-plugin/mods',
    ]);
    assert.deepEqual(packagesToCover(['pipeline-cli/src/foo.ts']), ['pipeline-cli']);
    assert.deepEqual(packagesToCover(['vscode-hierarchy/src/clock.ts']), ['vscode-hierarchy']);
  });
});

describe('main', () => {
  const ok = { status: 0 };
  it('prints one skip line and runs nothing for non-code pushes', async () => {
    const logs = [];
    const calls = [];
    const code = await main({
      loadSlots: freeSlots,
      facts: () => null,
      run: (...a) => (calls.push(a), ok),
      changed: () => ['docs/a.md', 'pipeline-cli/src/a.test.ts'],
      log: (m) => logs.push(m),
    });
    assert.equal(code, 0);
    assert.equal(calls.length, 0);
    assert.equal(logs.length, 1);
  });
  it('runs coverage in the touched package only, then the gate', async () => {
    const calls = [];
    const code = await main({
      loadSlots: freeSlots,
      facts: () => null,
      run: (cmd, args) => (calls.push([cmd, ...args]), ok),
      changed: () => ['pipeline-cli/src/a.ts'],
      log: () => {},
    });
    assert.equal(code, 0);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].slice(0, 4), ['pnpm', '--filter', './pipeline-cli', 'test:coverage']);
    assert.match(calls[1][1], /check-pr-patch-coverage\.mjs$/);
    assert.ok(!calls[1].includes('--threshold'));
  });
  it('fails when coverage run fails or the gate fails', async () => {
    assert.equal(
      await main({
        loadSlots: freeSlots,
        facts: () => null,
        run: () => ({ status: 1 }),
        changed: () => ['pipeline-cli/src/a.ts'],
        log: () => {},
      }),
      1,
    );
    let n = 0;
    assert.equal(
      await main({
        loadSlots: freeSlots,
        facts: () => null,
        run: () => ({ status: n++ === 0 ? 0 : 1 }),
        changed: () => ['pipeline-cli/src/a.ts'],
        log: () => {},
      }),
      1,
    );
  });
  it('honours the skip env var', async () => {
    process.env.AI_SDLC_SKIP_PATCH_COVERAGE_GATE = '1';
    try {
      assert.equal(
        await main({
          loadSlots: freeSlots,
          facts: () => null,
          run: () => assert.fail('no run'),
          log: () => {},
        }),
        0,
      );
    } finally {
      delete process.env.AI_SDLC_SKIP_PATCH_COVERAGE_GATE;
    }
  });
  it('spawns every child with the git repository variables stripped (incident 2026-10-30)', async () => {
    const saved = { GIT_DIR: process.env.GIT_DIR, GIT_PREFIX: process.env.GIT_PREFIX };
    process.env.GIT_DIR = '/elsewhere/.git/worktrees/x';
    process.env.GIT_PREFIX = '';
    const envs = [];
    try {
      await main({
        loadSlots: freeSlots,
        facts: () => null,
        run: (_cmd, _args, opts) => (envs.push(opts.env), ok),
        changed: () => ['pipeline-cli/src/a.ts'],
        log: () => {},
      });
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    assert.equal(envs.length, 2);
    for (const env of envs) {
      assert.ok(env, 'an explicit env is passed');
      for (const k of GIT_REPO_ENV_VARS) assert.ok(!(k in env), `${k} must not be inherited`);
      assert.equal(env.PATH, process.env.PATH);
    }
  });
});

describe('main verify slot (AISDLC-1186)', () => {
  const ok = { status: 0 };
  const changed = () => ['pipeline-cli/src/a.ts'];
  function fakeSlots(events, workers = 3) {
    return async () => ({
      verifySlotsRoot: () => '/host',
      acquireVerifySlot: async (dir) => {
        events.push(`acquire:${dir}`);
        return { workers, release: () => events.push('release') };
      },
    });
  }
  it('holds a slot for the whole run and gives each child its worker cap', async () => {
    const events = [];
    const envs = [];
    const code = await main({
      facts: () => null,
      loadSlots: fakeSlots(events),
      run: (_c, _a, o) => (events.push('run'), envs.push(o.env), ok),
      changed,
      log: () => {},
    });
    assert.equal(code, 0);
    assert.deepEqual(events, ['acquire:/host', 'run', 'run', 'release']);
    for (const e of envs) assert.equal(e.AI_SDLC_VITEST_MAX_WORKERS, '3');
  });
  it('releases after a failing package', async () => {
    const events = [];
    const code = await main({
      facts: () => null,
      loadSlots: fakeSlots(events),
      run: () => ({ status: 1 }),
      changed,
      log: () => {},
    });
    assert.equal(code, 1);
    assert.equal(events.at(-1), 'release');
  });
  it('releases after a failing patch gate', async () => {
    const events = [];
    let n = 0;
    const code = await main({
      facts: () => null,
      loadSlots: fakeSlots(events),
      run: () => ({ status: n++ === 0 ? 0 : 1 }),
      changed,
      log: () => {},
    });
    assert.equal(code, 1);
    assert.equal(events.at(-1), 'release');
  });
  it('releases on SIGTERM and SIGINT before exiting', async () => {
    for (const [sig, exit] of [
      ['SIGTERM', 143],
      ['SIGINT', 130],
    ]) {
      const events = [];
      const realExit = process.exit;
      process.exit = (c) => events.push(`exit:${c}`);
      try {
        await main({
          facts: () => null,
          loadSlots: fakeSlots(events),
          run: () => {
            process.emit(sig);
            return ok;
          },
          changed,
          log: () => {},
        });
      } finally {
        process.exit = realExit;
      }
      assert.ok(events.indexOf('release') < events.indexOf(`exit:${exit}`), sig);
      assert.equal(events.filter((e) => e === 'release').length, 1);
    }
  });
  it('takes a slot in a linked worktree that has no board directory (AISDLC-1769)', async () => {
    const base = mkdtempSync(join(tmpdir(), 'prepush-slot-'));
    const main_ = join(base, 'main');
    const wt = join(base, 'wt');
    const git = (cwd, ...args) =>
      execFileSync('git', args, { cwd, env: gitSafeEnv(), stdio: 'pipe' });
    try {
      mkdirSync(join(main_, 'scripts'), { recursive: true });
      mkdirSync(join(main_, 'pipeline-cli', 'dist', 'runtime'), { recursive: true });
      for (const f of ['pre-push-patch-coverage.mjs', 'check-pr-patch-coverage.mjs']) {
        copyFileSync(join(REPO_ROOT, 'scripts', f), join(main_, 'scripts', f));
      }
      writeFileSync(
        join(main_, 'pipeline-cli', 'package.json'),
        JSON.stringify({ type: 'module', scripts: { 'test:coverage': 'x' } }),
      );
      writeFileSync(
        join(main_, 'pipeline-cli', 'dist', 'runtime', 'verify-slots.js'),
        `export const verifySlotsRoot = () => '/host';
export const taken = [];
export async function acquireVerifySlot(root) {
  taken.push(root);
  return { workers: 2, release: () => taken.push('released') };
}
`,
      );
      git(base, 'init', '-q', main_);
      git(main_, 'add', '-A');
      git(main_, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'i');
      git(main_, 'worktree', 'add', '-q', wt);
      // the built module is untracked in a real checkout; here it is committed with the fixture
      assert.ok(!existsSync(join(wt, '.ai-sdlc', 'dispatch')));
      const hook = await import(
        pathToFileURL(join(wt, 'scripts', 'pre-push-patch-coverage.mjs')).href
      );
      const slots = await import(
        pathToFileURL(join(wt, 'pipeline-cli', 'dist', 'runtime', 'verify-slots.js')).href
      );
      let heldDuringRun;
      const code = await hook.main({
        facts: () => null,
        changed: () => ['pipeline-cli/src/a.ts'],
        run: () => ((heldDuringRun ??= [...slots.taken]), ok),
        log: () => {},
      });
      assert.equal(code, 0);
      assert.deepEqual(heldDuringRun, ['/host']);
      assert.deepEqual(slots.taken, ['/host', 'released']);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
  it('refuses when the built slot module predates the host-wide root', async () => {
    const logs = [];
    let ran = 0;
    const code = await main({
      facts: () => null,
      loadSlots: async () => ({ acquireVerifySlot: async () => assert.fail('not taken') }),
      run: () => (ran++, ok),
      changed,
      log: (m) => logs.push(m),
    });
    assert.equal(code, 1);
    assert.equal(ran, 0);
    assert.ok(logs.some((l) => /out of date/.test(l)));
  });
  it('refuses to run unslotted when the module cannot load', async () => {
    const logs = [];
    let ran = 0;
    const code = await main({
      facts: () => null,
      loadSlots: async () => {
        throw new Error('nope');
      },
      run: () => (ran++, ok),
      changed,
      log: (m) => logs.push(m),
    });
    assert.equal(code, 1);
    assert.equal(ran, 0);
    assert.ok(logs.some((l) => /refusing to run the coverage suite unslotted/.test(l)));
  });
  it('refuses when acquiring throws for another reason', async () => {
    let ran = 0;
    const code = await main({
      facts: () => null,
      loadSlots: async () => ({
        verifySlotsRoot: () => '/host',
        acquireVerifySlot: async () => {
          throw new Error('mkdir failed');
        },
      }),
      run: () => (ran++, ok),
      changed,
      log: () => {},
    });
    assert.equal(code, 1);
    assert.equal(ran, 0);
  });
  it('waits for a slot within the bound, never runs unslotted, and heartbeats', async () => {
    let t = 0;
    let polls = 0;
    let ran = 0;
    let beats = 0;
    let seenMax;
    const logs = [];
    const code = await main({
      facts: () => null,
      loadSlots: async () => ({
        verifySlotsRoot: () => '/host',
        acquireVerifySlot: async (_d, deps) => {
          seenMax = deps.maxWaitMs;
          for (let i = 0; i < 5; i++) (polls++, await deps.sleep(500));
          return { workers: 2, release() {}, heartbeat: () => beats++ };
        },
      }),
      now: () => t,
      sleep: async (ms) => {
        t += ms * 100; // minutes of waiting, under the 30-minute bound
      },
      run: () => (ran++, ok),
      changed,
      log: (m) => logs.push(m),
    });
    assert.equal(code, 0);
    assert.equal(polls, 5);
    assert.equal(ran, 2);
    assert.equal(beats, 1);
    assert.equal(seenMax, SLOT_WAIT_MS);
    assert.ok(Number.isFinite(SLOT_WAIT_MS));
    assert.ok(!logs.some((l) => /unslotted/.test(l)));
  });
  it('refuses with the slot module refusal text naming the holder (AISDLC-1413)', async () => {
    const logs = [];
    let ran = 0;
    const code = await main({
      facts: () => null,
      loadSlots: async () => ({
        verifySlotsRoot: () => '/host',
        acquireVerifySlot: async () => {
          const e = new Error('verify slot wait timed out after 30m 0s; held by: slot-1 pid 90586');
          e.name = 'VerifySlotWaitError';
          throw e;
        },
      }),
      run: () => (ran++, ok),
      changed,
      log: (m) => logs.push(m),
    });
    assert.equal(code, 1);
    assert.equal(ran, 0);
    assert.ok(logs.some((l) => /slot-1 pid 90586; refusing to run the coverage suite/.test(l)));
  });
  it('sends the slot module long-wait line to stderr with the hook clock (AISDLC-1383)', async () => {
    const errs = [];
    const orig = console.error;
    console.error = (m) => errs.push(m);
    let seenNow;
    try {
      const code = await main({
        facts: () => null,
        loadSlots: async () => ({
          verifySlotsRoot: () => '/host',
          acquireVerifySlot: async (_d, deps) => {
            seenNow = deps.now;
            deps.log('[verify-slots] waited 60s+ for /b/verify-slots/exclusive (pid 7)');
            return { workers: 2, release() {} };
          },
        }),
        now: () => 42,
        run: () => ok,
        changed,
        log: () => {},
      });
      assert.equal(code, 0);
    } finally {
      console.error = orig;
    }
    assert.equal(seenNow(), 42);
    assert.deepEqual(errs, ['[verify-slots] waited 60s+ for /b/verify-slots/exclusive (pid 7)']);
  });
  it('refuses (does not go unslotted) when a finite wait elapses', async () => {
    let t = 0;
    let ran = 0;
    const code = await main({
      facts: () => null,
      loadSlots: async () => ({
        verifySlotsRoot: () => '/host',
        acquireVerifySlot: async (_d, deps) => {
          for (;;) await deps.sleep(500);
        },
      }),
      now: () => t,
      sleep: async (ms) => {
        t += ms * 100;
      },
      waitMs: 1000,
      run: () => (ran++, ok),
      changed,
      log: () => {},
    });
    assert.equal(code, 1);
    assert.equal(ran, 0);
  });
});

describe('gitSafeEnv', () => {
  it('removes every git repository variable and keeps the rest, without mutating the input', () => {
    const input = { PATH: '/bin', GIT_DIR: '/x/.git', GIT_WORK_TREE: '/x', GIT_INDEX_FILE: '/x/i' };
    const out = gitSafeEnv(input);
    assert.deepEqual(out, { PATH: '/bin' });
    assert.equal(input.GIT_DIR, '/x/.git');
  });
  it('drops GIT_CONFIG_* trusted push overrides (AISDLC-1233)', () => {
    assert.deepEqual(
      gitSafeEnv({
        GIT_CONFIG_PARAMETERS: "'core.hooksPath=/x'",
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'a',
        GIT_CONFIG_VALUE_0: 'b',
        PATH: '/usr/bin',
      }),
      { PATH: '/usr/bin' },
    );
  });
  it('spawn path passes no GIT_CONFIG_* key to children (AISDLC-1233)', async () => {
    const saved = process.env.GIT_CONFIG_PARAMETERS;
    process.env.GIT_CONFIG_PARAMETERS = "'core.hooksPath=/x'";
    const envs = [];
    try {
      await main({
        loadSlots: freeSlots,
        facts: () => null,
        run: (_c, _a, opts) => (envs.push(opts.env), { status: 0 }),
        changed: () => ['pipeline-cli/src/a.ts'],
        log: () => {},
      });
    } finally {
      if (saved === undefined) delete process.env.GIT_CONFIG_PARAMETERS;
      else process.env.GIT_CONFIG_PARAMETERS = saved;
    }
    assert.ok(envs.length > 0);
    for (const env of envs) assert.ok(!Object.keys(env).some((k) => k.startsWith('GIT_CONFIG_')));
  });
  it('covers GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_COMMON_DIR and GIT_PREFIX', () => {
    for (const k of [
      'GIT_DIR',
      'GIT_WORK_TREE',
      'GIT_INDEX_FILE',
      'GIT_COMMON_DIR',
      'GIT_PREFIX',
    ]) {
      assert.ok(GIT_REPO_ENV_VARS.includes(k), k);
    }
  });
});

describe('sessionScrubbedEnv', () => {
  it('drops executor session keys and keeps unrelated variables', () => {
    const input = {
      PATH: '/bin',
      HOME: '/h',
      AI_SDLC_SKIP_X: '1',
      AI_SDLC_EXECUTOR_TASK: 'AISDLC-1',
      AI_SDLC_HIERARCHY_BOARD: '/b',
      GIT_DIR: '/x/.git',
    };
    const out = sessionScrubbedEnv(input);
    assert.deepEqual(out, { PATH: '/bin', HOME: '/h', AI_SDLC_SKIP_X: '1' });
    assert.equal(input.AI_SDLC_EXECUTOR_TASK, 'AISDLC-1');
  });
});

describe('.husky/pre-push', () => {
  const hook = readFileSync(join(REPO_ROOT, '.husky/pre-push'), 'utf-8');
  const lines = hook.split('\n');
  const unsetAt = lines.findIndex((l) => /^unset .*\bGIT_DIR\b/.test(l));

  it('unsets every git repository variable in GIT_REPO_ENV_VARS, before PUSH_STDIN is read', () => {
    assert.ok(unsetAt >= 0, 'an `unset ... GIT_DIR ...` line exists');
    for (const k of GIT_REPO_ENV_VARS) {
      assert.match(lines[unsetAt], new RegExp(`\\b${k}\\b`), `unset covers ${k}`);
    }
    // PUSH_STDIN= is the first statement of the gate chain and a stable anchor.
    const pushStdinAt = lines.findIndex((l) => /^PUSH_STDIN=/.test(l));
    assert.ok(pushStdinAt > unsetAt, 'the unset runs before the gate chain starts');
  });

  it('behaviourally: the hook preamble under sh drops the variables and keeps the rest', () => {
    const pushStdinAt = lines.findIndex((l) => /^PUSH_STDIN=/.test(l));
    const preamble = lines.slice(0, pushStdinAt).join('\n');
    const r = spawnSync('sh', ['-c', `${preamble}\nenv`], {
      encoding: 'utf-8',
      env: {
        PATH: process.env.PATH,
        GIT_DIR: '/elsewhere/.git/worktrees/x',
        GIT_PREFIX: '',
        GIT_WORK_TREE: '/elsewhere',
        GIT_INDEX_FILE: '/elsewhere/.git/index',
        GIT_AUTHOR_NAME: 'kept',
      },
    });
    assert.equal(r.status, 0, r.stderr);
    const keys = r.stdout.split('\n').map((l) => l.split('=')[0]);
    for (const k of GIT_REPO_ENV_VARS) assert.ok(!keys.includes(k), `${k} dropped`);
    assert.ok(keys.includes('GIT_AUTHOR_NAME'), 'unrelated GIT_* variables survive');
  });
});

describe('vitest.git-env.setup.mjs', () => {
  const setupPath = join(REPO_ROOT, 'vitest.git-env.setup.mjs');

  it('is the first setup file of the shared vitest config', async () => {
    const { sharedTestConfig } = await import(
      pathToFileURL(join(REPO_ROOT, 'vitest.shared.mjs')).href
    );
    assert.ok(existsSync(setupPath), 'setup file exists');
    assert.match(sharedTestConfig.setupFiles[0], /vitest\.git-env\.setup\.mjs$/);
  });

  it('deletes exactly the GIT_REPO_ENV_VARS list from a worker and keeps the rest', () => {
    const r = spawnSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(setupPath).href,
        '-e',
        'console.log(Object.keys(process.env).join("\\n"))',
      ],
      {
        encoding: 'utf-8',
        env: {
          PATH: process.env.PATH,
          GIT_DIR: '/elsewhere/.git/worktrees/x',
          GIT_PREFIX: '',
          GIT_WORK_TREE: '/elsewhere',
          GIT_INDEX_FILE: '/elsewhere/.git/index',
          GIT_COMMON_DIR: '/elsewhere/.git',
          GIT_AUTHOR_NAME: 'kept',
        },
      },
    );
    assert.equal(r.status, 0, r.stderr);
    const keys = r.stdout.trim().split('\n');
    for (const k of GIT_REPO_ENV_VARS) assert.ok(!keys.includes(k), `${k} deleted`);
    assert.ok(keys.includes('GIT_AUTHOR_NAME'), 'GIT_AUTHOR_NAME kept');
    assert.ok(keys.includes('PATH'), 'PATH kept');
  });

  it('spells the same list as GIT_REPO_ENV_VARS (no drift between the three layers)', () => {
    const src = readFileSync(setupPath, 'utf-8');
    const listed = [...src.matchAll(/'(GIT_[A-Z_]+)'/g)].map((m) => m[1]);
    assert.deepEqual(listed.sort(), [...GIT_REPO_ENV_VARS].sort());
  });
});

describe('formatLineRanges', () => {
  it('collapses consecutive lines', () => {
    assert.equal(formatLineRanges([3, 4, 5, 9, 11, 12]), '3-5, 9, 11-12');
    assert.equal(formatLineRanges([]), '');
  });
});

describe('pass record (AISDLC-1845)', () => {
  const scope = { packages: ['pipeline-cli'], full: false };
  const withDir = async (fn) => {
    const dir = mkdtempSync(join(tmpdir(), 'patch-gate-'));
    try {
      await fn({ tree: 'T', mergeBase: 'B', thresholds: 'H', dir: join(dir, 'patch-gate') });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const push = async (facts, status = 0) => {
    const calls = [];
    let slots = 0;
    const code = await main({
      loadSlots: async () => {
        slots += 1;
        return freeSlots();
      },
      facts: () => facts,
      run: (cmd) => (calls.push(cmd), { status }),
      changed: () => ['pipeline-cli/src/a.ts'],
      log: () => {},
    });
    return { code, calls: calls.length, slots };
  };

  it('a passing push is recorded and the next one runs nothing and takes no slot', () =>
    withDir(async (facts) => {
      assert.deepEqual(await push(facts), { code: 0, calls: 2, slots: 1 });
      assert.deepEqual(await push(facts), { code: 0, calls: 0, slots: 0 });
    }));

  it('a failing run is not recorded', () =>
    withDir(async (facts) => {
      assert.equal((await push(facts, 1)).code, 1);
      assert.equal((await push(facts)).calls, 2);
    }));

  const changes = {
    'the tree': { tree: 'T2' },
    'the merge base': { mergeBase: 'B2' },
    'the threshold file': { thresholds: 'H2' },
  };
  for (const [name, change] of Object.entries(changes)) {
    it(`runs the gate when ${name} changed`, () =>
      withDir(async (facts) => {
        writePass(facts, scope);
        assert.equal((await push({ ...facts, ...change })).calls, 2);
      }));
  }

  it('runs the gate when the scope changed', () =>
    withDir(async (facts) => {
      writePass(facts, { packages: ['orchestrator'], full: false });
      assert.equal((await push(facts)).calls, 2);
      writePass(facts, scope);
      assert.match(passMismatch(facts, { ...scope, full: true }), /narrower/);
      writePass(facts, { ...scope, full: true });
      assert.equal(passMismatch(facts, { ...scope, full: true }), null);
    }));

  it('runs the gate on a missing or unreadable record', () =>
    withDir(async (facts) => {
      assert.ok(passMismatch(facts, scope));
      assert.ok(passMismatch(null, scope));
      mkdirSync(facts.dir, { recursive: true });
      writeFileSync(join(facts.dir, 'T.json'), '{ not json');
      assert.equal((await push(facts)).calls, 2);
    }));

  it('an unwritable record directory does not fail the push', () =>
    withDir(async (facts) => {
      writeFileSync(facts.dir, 'a file');
      assert.equal((await push(facts)).code, 0);
    }));

  it('gateFacts keeps records in the git dir, ignores one in the branch and a dirty tree', () => {
    const root = mkdtempSync(join(tmpdir(), 'patch-gate-repo-'));
    const env = gitSafeEnv();
    const git = (...a) => execFileSync('git', a, { cwd: root, env, encoding: 'utf-8' }).trim();
    try {
      git('init', '-q');
      git('config', 'user.email', 't@example.invalid');
      git('config', 'user.name', 't');
      git('config', 'commit.gpgsign', 'false');
      mkdirSync(join(root, '.ai-sdlc', 'patch-gate'), { recursive: true });
      writeFileSync(join(root, '.ai-sdlc', 'patch-coverage.yaml'), 'target: 90\ntolerance: 1\n');
      git('add', '-A');
      git('-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'init');
      git('update-ref', 'refs/remotes/origin/main', 'HEAD');
      const facts = gateFacts(env, root);
      assert.match(facts.tree, /^[0-9a-f]{64}$/);
      assert.ok(facts.dir.endsWith(join('.git', 'ai-sdlc', 'patch-gate')));
      // a record committed to the branch is not where the gate looks
      const planted = join(root, '.ai-sdlc', 'patch-gate', `${facts.tree}.json`);
      writeFileSync(planted, JSON.stringify({ ...facts, ...scope }));
      assert.equal(gateFacts(env, root), null);
      git('add', '-A');
      git('-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'plant');
      const planted2 = gateFacts(env, root);
      assert.notEqual(planted2.tree, facts.tree);
      assert.ok(passMismatch(planted2, scope));
      // lifecycle paths, uncommitted or committed, leave the key unchanged
      for (const dir of ['backlog/tasks', '.ai-sdlc/reviews']) {
        mkdirSync(join(root, dir), { recursive: true });
        writeFileSync(join(root, dir, 'x.md'), 'x\n');
      }
      assert.equal(gateFacts(env, root).tree, planted2.tree);
      git('add', '-A');
      git('-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'lifecycle');
      assert.equal(gateFacts(env, root).tree, planted2.tree);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('pre-push narrows to related files (AISDLC-1377, DEC-0423)', () => {
  const ok = { status: 0 };
  it('passes related files to vitest and still runs the patch gate', async () => {
    const calls = [];
    const code = await main({
      loadSlots: freeSlots,
      facts: () => null,
      run: (cmd, args) => (calls.push([cmd, ...args]), ok),
      changed: () => ['pipeline-cli/src/steps/verify-commands.ts'],
      log: () => {},
    });
    assert.equal(code, 0);
    assert.deepEqual(calls[0].slice(-5), [
      '--coverage.thresholds.lines=0',
      '--coverage.thresholds.functions=0',
      '--coverage.thresholds.branches=0',
      '--coverage.thresholds.statements=0',
      'src/steps/verify-commands.ts',
    ]);
    assert.match(calls.at(-1)[1], /check-pr-patch-coverage\.mjs$/);
  });
  it('relatedFilesByPackage keeps existing files and drops packages with config changes', () => {
    const exists = (f) => f !== 'pipeline-cli/src/gone.ts';
    assert.deepEqual(
      relatedFilesByPackage(
        ['pipeline-cli', 'orchestrator'],
        [
          'pipeline-cli/src/a.ts',
          'pipeline-cli/src/gone.ts',
          'orchestrator/package.json',
          'orchestrator/src/b.ts',
        ],
        exists,
      ),
      { 'pipeline-cli': ['src/a.ts'] },
    );
  });
  it('coverageArgs uses vitest related, or the whole package without files', () => {
    assert.ok(coverageArgs('pipeline-cli', ['src/a.ts']).includes('related'));
    assert.ok(coverageArgs('pipeline-cli', ['src/a.ts']).includes('--passWithNoTests'));
    assert.deepEqual(coverageArgs('pipeline-cli', []), [
      '--filter',
      './pipeline-cli',
      'test:coverage',
    ]);
  });
  it('still fails when the gate finds an uncovered changed line', async () => {
    const code = await main({
      loadSlots: freeSlots,
      facts: () => null,
      run: (cmd, args) => (/check-pr-patch-coverage/.test(args[0] ?? '') ? { status: 1 } : ok),
      changed: () => ['pipeline-cli/src/a.ts'],
      log: () => {},
    });
    assert.equal(code, 1);
  });
});
