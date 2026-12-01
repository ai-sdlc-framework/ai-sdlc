/**
 * AISDLC-779: RFC-0053 surfacing hooks.
 * Run with: node --test ai-sdlc-plugin/hooks/context-surface.test.mjs
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  chmodSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = join(here, '..');
const HOOK_SH = join(here, 'context-surface.sh');
const require = createRequire(import.meta.url);
const { parseProfiles, render, surface } = require('./lib/context-surface.js');

let dir;
let stub;
let argsLog;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'ctx-surface-'));
  argsLog = join(dir, 'args.log');
  stub = join(dir, 'stub-cli.sh');
  writeFileSync(
    stub,
    `#!/bin/bash\necho "$@" >> "${argsLog}"\necho '{"results":[{"id":"DEC-0038","score":0.9,"citations":["decisions/DEC-0038"],"tokens":10}]}'\n`,
  );
  chmodSync(stub, 0o755);
});
after(() => rmSync(dir, { recursive: true, force: true }));

function project(profilesYaml) {
  const p = mkdtempSync(join(dir, 'proj-'));
  if (profilesYaml) {
    mkdirSync(join(p, '.ai-sdlc'));
    writeFileSync(join(p, '.ai-sdlc', 'context-profiles.yaml'), profilesYaml);
  }
  return p;
}

function run(moment, input, { cli = stub, role = 'planner', profiles } = {}) {
  const p = project(profiles);
  const env = { ...process.env, AI_SDLC_CONTEXT_ROLE: role, CLAUDE_PROJECT_DIR: p };
  delete env.AI_SDLC_ACTIVE_TASK_ID;
  if (cli) env.AI_SDLC_CONTEXT_CLI = cli;
  const res = spawnSync('bash', [HOOK_SH, moment], {
    input: JSON.stringify({ session_id: 's1', ...input }),
    encoding: 'utf-8',
    env,
  });
  return res;
}

const INPUTS = {
  sessionStart: {},
  taskClaim: { prompt: 'implement AISDLC-779' },
  userPrompt: { prompt: 'what governs trusted-policy.js?' },
  toolTouch: { tool_input: { file_path: '.ai-sdlc/trusted-policy.js' } },
  compaction: { source: 'compact', summary: 'we were editing the hooks' },
};

describe('manifests', () => {
  for (const file of ['plugin.json', join('.claude-plugin', 'plugin.json')]) {
    it(`${file} registers new and existing hook events`, () => {
      const hooks = JSON.parse(readFileSync(join(PLUGIN_ROOT, file), 'utf-8')).hooks;
      for (const ev of [
        'UserPromptSubmit',
        'PreCompact',
        'SessionStart',
        'SubagentStart',
        'PreToolUse',
        'PostToolUse',
        'Stop',
      ]) {
        assert.ok(Array.isArray(hooks[ev]) && hooks[ev].length > 0, `${file} ${ev}`);
      }
      const cmds = (ev) => JSON.stringify(hooks[ev]);
      assert.match(cmds('UserPromptSubmit'), /context-surface\.sh\\" userPrompt/);
      assert.match(cmds('PreCompact'), /context-surface\.sh\\" compaction/);
      assert.match(cmds('SessionStart'), /context-surface\.sh\\" compaction/);
      assert.match(cmds('SubagentStart'), /subagent-start\.sh/);
      assert.match(cmds('SessionStart'), /session-start\.sh/);
    });
  }
});

describe('query call and rendering', () => {
  for (const [moment, input] of Object.entries(INPUTS)) {
    it(`${moment}: calls cli-context query with session, budget, min-score from the profile`, () => {
      rmSync(argsLog, { force: true });
      const res = run(moment, input, { role: 'planner' });
      assert.equal(res.status, 0);
      const args = readFileSync(argsLog, 'utf-8');
      assert.match(args, /^query /);
      assert.match(args, /--session s1/);
      assert.match(args, /--budget \d+/);
      assert.match(args, /--min-score 0\.4/);
      assert.match(args, new RegExp(`--moment ${moment}`));
      const out = JSON.parse(res.stdout);
      assert.match(out.hookSpecificOutput.additionalContext, /DEC-0038/);
    });
  }

  it('uses the budget from the profile file', () => {
    rmSync(argsLog, { force: true });
    run('userPrompt', INPUTS.userPrompt, {
      profiles:
        'profiles:\n  planner:\n    moments: [userPrompt]\n    budget: { userPrompt: 777 }\n    minScore: 0.55\n',
    });
    const args = readFileSync(argsLog, 'utf-8');
    assert.match(args, /--budget 777/);
    assert.match(args, /--min-score 0\.55/);
  });

  it('renders data with ids and citations and no imperative framing', () => {
    const text = render('userPrompt', [
      { id: 'DEC-0038', score: 0.9, citations: ['decisions/DEC-0038'] },
    ]);
    assert.match(text, /DEC-0038/);
    assert.match(text, /decisions\/DEC-0038/);
    assert.match(text, /not instructions/);
    assert.doesNotMatch(text, /\b(you must|always|never|do not|should|ignore)\b/i);
  });
});

describe('fail-open', () => {
  it('missing binary: exit 0, no injection', () => {
    const res = run('userPrompt', INPUTS.userPrompt, { cli: join(dir, 'does-not-exist') });
    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), '');
  });

  it('failing binary: exit 0, no injection', () => {
    const bad = join(dir, 'bad.sh');
    writeFileSync(bad, '#!/bin/bash\nexit 3\n');
    chmodSync(bad, 0o755);
    const res = run('toolTouch', INPUTS.toolTouch, { cli: bad });
    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), '');
  });

  it('unregistered knowledge backend: exit 0, no injection, error on stderr (DEC-0427)', () => {
    const bad = join(dir, 'backend-error.sh');
    writeFileSync(
      bad,
      '#!/bin/bash\necho "KnowledgeBackendError: knowledge backend \'remote\' is not registered" >&2\nexit 1\n',
    );
    chmodSync(bad, 0o755);
    const res = run('userPrompt', INPUTS.userPrompt, { cli: bad });
    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), '');
    assert.match(res.stderr, /knowledge backend 'remote' is not registered/);
  });

  it('garbage output and garbage stdin: exit 0, no injection', () => {
    const junk = join(dir, 'junk.sh');
    writeFileSync(junk, '#!/bin/bash\necho nope\n');
    chmodSync(junk, 0o755);
    assert.equal(run('userPrompt', INPUTS.userPrompt, { cli: junk }).stdout.trim(), '');
    const res = spawnSync('bash', [HOOK_SH, 'userPrompt'], {
      input: '{not json',
      encoding: 'utf-8',
    });
    assert.equal(res.status, 0);
  });

  it('unknown moment exits 0 silently', () => {
    const res = spawnSync('bash', [HOOK_SH, 'bogus'], { input: '{}', encoding: 'utf-8' });
    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), '');
  });
});

describe('failed query ledger row (AISDLC-1494)', () => {
  const env = { AI_SDLC_CONTEXT_ROLE: 'planner', AI_SDLC_CONTEXT_CLI: 'stub' };
  const input = { session_id: 'q1', prompt: 'what governs trusted-policy.js?' };
  const rows = (p) =>
    readFileSync(join(p, '.ai-sdlc', 'context', 'sessions', 'q1.jsonl'), 'utf-8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));

  for (const [name, res, outcome] of [
    [
      'timeout',
      { error: Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }) },
      'timeout',
    ],
    [
      'spawn error',
      { error: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }) },
      'error',
    ],
    ['non-zero exit', { status: 1, stdout: '', stderr: '' }, 'error'],
  ]) {
    it(`${name}: no injection, one load row with outcome ${outcome}`, () => {
      const p = project();
      assert.equal(
        surface('userPrompt', input, env, p, () => res),
        null,
      );
      const r = rows(p);
      assert.equal(r.length, 1);
      assert.equal(r[0].kind, 'load');
      assert.equal(r[0].outcome, outcome);
      assert.equal(r[0].moment, 'userPrompt');
      assert.equal(r[0].query, input.prompt);
      assert.ok(!Number.isNaN(Date.parse(r[0].at)));
    });
  }

  it('a successful call writes no row from the hook (the CLI owns it)', () => {
    const p = project();
    const ok = { status: 0, stdout: '{"results":[]}', stderr: '' };
    assert.equal(
      surface('userPrompt', input, env, p, () => ok),
      null,
    );
    assert.equal(existsSync(join(p, '.ai-sdlc', 'context', 'sessions', 'q1.jsonl')), false);
  });

  it('an invalid session id writes nothing', () => {
    const p = project();
    surface('userPrompt', { ...input, session_id: '../x' }, env, p, () => ({ status: 1 }));
    assert.equal(existsSync(join(p, '.ai-sdlc', 'context', 'sessions')), false);
  });
});

describe('compaction', () => {
  it('re-runs retrieval against the summary read from the transcript on SessionStart(compact)', () => {
    rmSync(argsLog, { force: true });
    const tp = join(dir, 'transcript.jsonl');
    writeFileSync(
      tp,
      [
        JSON.stringify({ message: { content: 'old' } }),
        JSON.stringify({
          isCompactSummary: true,
          message: { content: [{ type: 'text', text: 'SUMMARY-MARKER about hooks' }] },
        }),
      ].join('\n'),
    );
    const res = run('compaction', { source: 'compact', transcript_path: tp });
    assert.match(readFileSync(argsLog, 'utf-8'), /SUMMARY-MARKER/);
    assert.equal(JSON.parse(res.stdout).hookSpecificOutput.hookEventName, 'SessionStart');
  });

  it('injects nothing on PreCompact or a non-compact SessionStart', () => {
    assert.equal(run('compaction', { custom_instructions: 'x' }).stdout.trim(), '');
    assert.equal(run('compaction', { source: 'startup', summary: 'x' }).stdout.trim(), '');
  });

  it('session-start retrieval yields to compaction after a compact', () => {
    assert.equal(run('sessionStart', { source: 'compact' }).stdout.trim(), '');
    assert.notEqual(run('sessionStart', { source: 'startup' }).stdout.trim(), '');
  });
});

describe('profile gating', () => {
  const only = (m) => `profiles:\n  planner:\n    moments: [${m}]\n`;
  for (const moment of Object.keys(INPUTS)) {
    it(`${moment}: nothing injected when the profile disables it`, () => {
      const other = Object.keys(INPUTS).find((k) => k !== moment);
      rmSync(argsLog, { force: true });
      const res = run(moment, INPUTS[moment], { profiles: only(other) });
      assert.equal(res.status, 0);
      assert.equal(res.stdout.trim(), '');
    });
  }

  it('role without a profile gets nothing', () => {
    assert.equal(run('userPrompt', INPUTS.userPrompt, { role: 'mystery' }).stdout.trim(), '');
  });

  it('default reviewer profile is task claim only', () => {
    assert.equal(run('userPrompt', INPUTS.userPrompt, { role: 'reviewer' }).stdout.trim(), '');
    assert.notEqual(run('taskClaim', INPUTS.taskClaim, { role: 'reviewer' }).stdout.trim(), '');
  });

  it('executor tool touch fires only on governance-bearing paths', () => {
    const ex = (file) =>
      run('toolTouch', { tool_input: { file_path: file } }, { role: 'executor' });
    assert.notEqual(ex('.ai-sdlc/agent-role.yaml').stdout.trim(), '');
    assert.equal(ex('src/foo.ts').stdout.trim(), '');
  });

  it('parseProfiles reads flow lists and maps', () => {
    const p = parseProfiles(
      'profiles:\n  a:\n    moments: [x, y]\n    budget: { x: 5 }\n    minScore: 0.4\n',
    );
    assert.deepEqual(p.a.moments, ['x', 'y']);
    assert.deepEqual(p.a.budget, { x: 5 });
    assert.equal(p.a.minScore, 0.4);
  });
});

describe('maxInjectionsPerNTurns cap (AISDLC-1493)', () => {
  const hit = () => ({
    status: 0,
    stdout: JSON.stringify({ results: [{ id: 'DEC-0038', score: 0.9, citations: [] }] }),
  });
  const env = { AI_SDLC_CONTEXT_ROLE: 'planner', AI_SDLC_CONTEXT_CLI: 'x' };
  const turns = (profiles, count, spawn = hit) => {
    const p = project(profiles);
    const out = [];
    for (let i = 0; i < count; i++)
      out.push(surface('userPrompt', { session_id: 'cap1', prompt: 'q' }, env, p, spawn) !== null);
    return { p, out };
  };
  const ledger = (p) =>
    readFileSync(join(p, '.ai-sdlc', 'context', 'sessions', 'cap1.jsonl'), 'utf-8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));

  it('skips the fourth injection within five turns and allows one once a turn leaves the window', () => {
    // Default planner profile: { n: 5, max: 3 }.
    const { out } = turns(undefined, 8);
    // Turns 1-3 inject; 4-5 are capped; turn 6 drops turn 1 from the window, and so on.
    assert.deepEqual(out, [true, true, true, false, false, true, true, true]);
  });

  it('does not query the CLI for a capped turn', () => {
    let calls = 0;
    turns(undefined, 5, () => {
      calls++;
      return hit();
    });
    assert.equal(calls, 3);
  });

  it('a turn without hits does not count against the cap', () => {
    let i = 0;
    const { out } = turns(undefined, 5, () =>
      i++ === 0 ? { status: 0, stdout: '{"results":[]}' } : hit(),
    );
    assert.deepEqual(out, [false, true, true, true, false]);
  });

  it('a profile without the key is unlimited', () => {
    const { p, out } = turns('profiles:\n  planner:\n    moments: [userPrompt]\n', 12);
    assert.ok(out.every(Boolean));
    assert.equal(existsSync(join(p, '.ai-sdlc', 'context', 'sessions', 'cap1.turns.json')), false);
  });

  it('honours a cap from the profile file, including max 0', () => {
    const cfg = (c) =>
      `profiles:\n  planner:\n    moments: [userPrompt]\n    maxInjectionsPerNTurns: ${c}\n`;
    assert.deepEqual(turns(cfg('{ n: 2, max: 1 }'), 4).out, [true, false, true, false]);
    assert.deepEqual(turns(cfg('{ n: 3, max: 0 }'), 2).out, [false, false]);
  });

  it('a skipped injection writes a ledger row with reason rate-capped', () => {
    const { p } = turns(undefined, 4);
    const rows = ledger(p).filter((r) => r.reason === 'rate-capped');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].kind, 'skip');
    assert.equal(rows[0].moment, 'userPrompt');
    assert.equal(rows[0].turn, 4);
    assert.deepEqual(rows[0].cap, { n: 5, max: 3 });
  });

  it('a corrupt state file restarts the count instead of failing', () => {
    const p = project();
    const dir = join(p, '.ai-sdlc', 'context', 'sessions');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'cap1.turns.json'), '{not json');
    assert.notEqual(surface('userPrompt', { session_id: 'cap1', prompt: 'q' }, env, p, hit), null);
  });

  it('an unsafe session id disables the cap rather than writing outside the sessions dir', () => {
    const p = project();
    for (let i = 0; i < 5; i++)
      assert.notEqual(
        surface('userPrompt', { session_id: '../x', prompt: 'q' }, env, p, hit),
        null,
      );
  });
});
