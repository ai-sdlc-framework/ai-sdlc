/**
 * AISDLC-1916: the Claude Code and Codex adapter, and one table of guard cases
 * run in both input forms against the real hooks.
 *
 * Run with: node --test ai-sdlc-plugin/hooks/lib/tool-call.test.mjs
 */

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { parsePatch, parseToolCall, launchRoles } = require('./tool-call.js');

const HOOKS = ['enforce-blocked-actions.js', 'parent-on-main.js', 'enforce-role-tools.js'].map(
  (f) => join(here, '..', f),
);
const fixture = (name) =>
  JSON.parse(readFileSync(join(here, 'fixtures', 'codex', `pre-tool-use-${name}.json`), 'utf-8'));

let root;
let main;
let wt;
let plain;

before(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'tool-call-')));
  main = join(root, 'main');
  wt = join(main, '.worktrees', 'aisdlc-1');
  plain = join(root, 'plain');
  mkdirSync(join(main, '.ai-sdlc'), { recursive: true });
  mkdirSync(plain);
  writeFileSync(
    join(main, '.ai-sdlc', 'agent-role.yaml'),
    "role: coding-agent\nblockedPaths:\n  - 'blocked/**'\n",
  );
  writeFileSync(join(main, '.ai-sdlc', 'context.yaml'), 'knowledge:\n  dataRoomRoot: data\n');
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: main,
      stdio: 'ignore',
    });
  git('init', '-b', 'main');
  git('add', '.');
  git('commit', '-m', 'init');
  git('worktree', 'add', '-b', 'ai-sdlc/aisdlc-1-x', wt);
  writeFileSync(join(wt, '.active-task'), 'AISDLC-1\n');
  mkdirSync(join(main, 'backlog', 'tasks'), { recursive: true });
  writeFileSync(
    join(main, 'backlog', 'tasks', 'aisdlc-1 - x.md'),
    '---\nid: AISDLC-1\nlabels:\n  - bug\n---\n',
  );
});

after(() => rmSync(root, { recursive: true, force: true }));

const patchText = (...body) => ['*** Begin Patch', ...body, '*** End Patch', ''].join('\n');

/** The environment of a hook: nothing inherited from the session running the tests. */
const hookEnv = (extra) => ({ PATH: process.env.PATH, HOME: join(root, 'home'), ...extra });

function decide(input, env) {
  for (const hook of HOOKS) {
    const res = spawnSync('node', [hook], {
      input: JSON.stringify(input),
      cwd: input.cwd,
      env: hookEnv(env),
      encoding: 'utf-8',
      timeout: 20000,
    });
    assert.equal(res.status, 0, `${hook}: ${res.stderr}`);
    if (!res.stdout.trim()) continue;
    const out = JSON.parse(res.stdout).hookSpecificOutput;
    if (out.permissionDecision === 'deny') return 'deny';
  }
  return 'allow';
}

const claudeInput = (cwd, tool, input) => ({
  hook_event_name: 'PreToolUse',
  cwd,
  tool_name: tool,
  tool_input: input,
});
const codexInput = (cwd, tool, input) => ({
  ...fixture(tool === 'apply_patch' ? 'apply-patch' : 'shell'),
  cwd,
  tool_name: tool,
  tool_input: input,
});

const claudeDecision = (calls, cwd, env = {}) =>
  calls
    .map(([tool, input]) =>
      decide(claudeInput(cwd, tool, input), { CLAUDE_PROJECT_DIR: main, ...env }),
    )
    .includes('deny')
    ? 'deny'
    : 'allow';
const codexDecision = ([tool, input], cwd, env = {}) =>
  decide(codexInput(cwd, tool, input), { AI_SDLC_ROLE: 'developer', ...env });

const run = (command) => ({
  claude: [['Bash', { command }]],
  codex: ['Bash', { command }],
});
const write = (p) => ['Write', { file_path: p, content: 'x' }];
const edit = (p) => ['Edit', { file_path: p, old_string: 'a', new_string: 'b' }];
const patch = (...body) => ['apply_patch', { command: patchText(...body) }];
const add = (p) => [`*** Add File: ${p}`, '+x'];
const update = (p) => [`*** Update File: ${p}`, '@@', '-a', '+b'];
const remove = (p) => [`*** Delete File: ${p}`];
const move = (from, to) => [`*** Update File: ${from}`, `*** Move to: ${to}`, '@@', '-a', '+b'];

const EXECUTOR = { AI_SDLC_HIERARCHY_ROLE: 'executor' };

/** name, expected decision, and the call in both forms (paths relative to the cwd). */
const table = () => {
  const files = (claude, ...body) => ({
    claude: claude.map(([make, p]) => make(join(wt, p))),
    codex: patch(...body),
  });
  const newTask = 'backlog/tasks/AISDLC-9 - y.md';
  return [
    ['a plain shell command', 'allow', run('ls')],
    ['a force push to main', 'deny', run('git push --force origin main')],
    ['a tmux kill-server', 'deny', run('tmux kill-server')],
    ['a pull request approval', 'deny', run('gh pr review 1 --approve')],
    ['a branch created in the parent', 'deny', { ...run('git checkout -b other'), cwd: main }],
    [
      'a task branch pushed from the parent',
      'deny',
      { ...run('git push origin ai-sdlc/aisdlc-1-x'), cwd: main },
    ],
    ['an added file', 'allow', files([[write, 'src/a.txt']], ...add('src/a.txt'))],
    ['an updated file', 'allow', files([[edit, 'src/a.txt']], ...update('src/a.txt'))],
    ['a blocked add', 'deny', files([[write, 'blocked/a']], ...add('blocked/a'))],
    [
      'an allowed and a blocked add',
      'deny',
      files(
        [
          [write, 'ok'],
          [write, 'blocked/a'],
        ],
        ...add('ok'),
        ...add('blocked/a'),
      ),
    ],
    [
      'an allowed and a blocked update',
      'deny',
      files(
        [
          [edit, 'ok'],
          [edit, 'blocked/a'],
        ],
        ...update('ok'),
        ...update('blocked/a'),
      ),
    ],
    [
      'an allowed and a blocked delete',
      'deny',
      files(
        [
          [edit, 'ok'],
          [edit, 'blocked/a'],
        ],
        ...remove('ok'),
        ...remove('blocked/a'),
      ),
    ],
    [
      'a move from a blocked path',
      'deny',
      files(
        [
          [edit, 'blocked/a'],
          [write, 'ok'],
        ],
        ...move('blocked/a', 'ok'),
      ),
    ],
    [
      'a move onto a blocked path',
      'deny',
      files(
        [
          [edit, 'ok'],
          [write, 'blocked/a'],
        ],
        ...move('ok', 'blocked/a'),
      ),
    ],
    [
      'a marker indented like a context line',
      'deny',
      files(
        [
          [edit, 'ok'],
          [edit, 'blocked/a'],
        ],
        ...update('ok'),
        ' *** Delete File: blocked/a',
      ),
    ],
    ['a test file under a bug task', 'deny', files([[write, 'a.test.mjs']], ...add('a.test.mjs'))],
    [
      'a write into the parent from a worktree',
      'deny',
      { claude: [write(join(main, 'x.txt'))], codex: patch(...add('../../x.txt')) },
    ],
    [
      'a write into the parent from the parent',
      'deny',
      { claude: [write(join(main, 'x.txt'))], codex: patch(...add('x.txt')), cwd: main },
    ],
    [
      'a write into the data room',
      'deny',
      { claude: [write(join(main, 'data', 'f'))], codex: patch(...add('../../data/f')) },
    ],
    [
      'an untrusted write of package.json',
      'deny',
      {
        ...files([[write, 'package.json']], ...add('package.json')),
        env: { AI_SDLC_UNTRUSTED_RUN: '1' },
      },
    ],
    [
      'an executor answering a decision',
      'deny',
      { ...run('node bin/cli-decisions.mjs answer DEC-1 a'), env: EXECUTOR },
    ],
    [
      'an executor landing a release',
      'deny',
      { ...run('node bin/cli-merge-if-eligible.mjs 1 --source-kind release'), env: EXECUTOR },
    ],
    [
      'an executor listing decisions',
      'allow',
      { ...run('node bin/cli-decisions.mjs list'), env: EXECUTOR },
    ],
    [
      'an executor creating a top-level task file',
      'deny',
      { ...files([[write, newTask]], ...add(newTask)), env: EXECUTOR },
    ],
  ];
};

describe('the same guard case in both input forms', () => {
  it('gives the same, expected decision', () => {
    for (const [name, expected, c] of table()) {
      const cwd = c.cwd ?? wt;
      assert.equal(claudeDecision(c.claude, cwd, c.env), expected, `Claude Code: ${name}`);
      assert.equal(codexDecision(c.codex, cwd, c.env), expected, `Codex: ${name}`);
    }
  });
});

describe('Codex input no guard can read', () => {
  const unreadable = () => [
    ['an unknown tool', 'exec_command', { cmd: 'ls' }],
    ['a patch without an end', 'apply_patch', { command: '*** Begin Patch\n*** Add File: a\n+x' }],
    ['a patch with an unknown marker', 'apply_patch', { command: patchText('*** Copy File: a') }],
    ['a patch wrapped in a heredoc', 'apply_patch', { command: `<<EOF\n${patchText()}EOF` }],
    ['a patch with no text', 'apply_patch', {}],
    ['a shell call with no command', 'Bash', { command: ['ls'] }],
  ];

  it('is denied in a task worktree', () => {
    for (const [name, tool, input] of unreadable()) {
      assert.equal(codexDecision([tool, input], wt), 'deny', name);
    }
  });

  it('an unknown tool is allowed outside a task worktree', () => {
    assert.equal(codexDecision(['exec_command', {}], plain), 'allow');
  });

  it('an unreadable patch is denied in the parent checkout too', () => {
    assert.equal(codexDecision(['apply_patch', {}], main), 'deny');
  });
});

describe('the action guard on its own', () => {
  const guard = HOOKS[0];
  const runGuard = (input, env = {}, nodeArgs = []) =>
    spawnSync('node', [...nodeArgs, guard], {
      input: JSON.stringify(input),
      cwd: input.cwd,
      env: hookEnv(env),
      encoding: 'utf-8',
      timeout: 20000,
    });
  const verdict = (input, env) => {
    const res = runGuard(input, env);
    assert.equal(res.status, 0, res.stderr);
    if (!res.stdout.trim()) return 'allow';
    return JSON.parse(res.stdout).hookSpecificOutput.permissionDecision;
  };
  const unchecked = () => [
    ['an unreadable patch', 'apply_patch', {}],
    ['a shell call without a command', 'Bash', {}],
    ['an unknown tool', 'exec_command', { cmd: 'ls' }],
  ];
  const UNTRUSTED = { AI_SDLC_UNTRUSTED_RUN: '1' };

  it('denies an unreadable Codex call of an untrusted run outside a task worktree', () => {
    for (const [name, tool, input] of unchecked()) {
      assert.equal(verdict(codexInput(plain, tool, input), UNTRUSTED), 'deny', name);
    }
  });

  it('allows the same calls of a trusted run there', () => {
    for (const [name, tool, input] of unchecked()) {
      assert.equal(verdict(codexInput(plain, tool, input)), 'allow', name);
    }
  });

  it('leaves a Claude Code call as it was, trusted or not', () => {
    for (const env of [{}, UNTRUSTED]) {
      for (const [tool, input] of [
        ['Bash', {}],
        ['Unheard', {}],
      ]) {
        assert.equal(verdict(claudeInput(plain, tool, input), env), 'allow', tool);
      }
    }
  });

  it('exits 2 when parsing a Codex call throws', () => {
    const preload = join(root, 'throwing-parse.cjs');
    writeFileSync(
      preload,
      `require(${JSON.stringify(join(here, 'tool-call.js'))}).parseToolCall = () => {
  throw new Error('parse failed');
};
`,
    );
    const args = ['--require', preload];
    const codex = runGuard(codexInput(plain, 'Bash', { command: 'ls' }), {}, args);
    assert.equal(codex.status, 2, codex.stderr);
    assert.match(codex.stderr, /parse failed/);
    const claude = runGuard(claudeInput(plain, 'Bash', { command: 'ls' }), {}, args);
    assert.equal(claude.status, 1, claude.stderr);
  });

  it('reads the --input file of a review', () => {
    const command = 'gh api repos/o/r/pulls/1/reviews --input review.json';
    for (const [event, expected] of [
      ['COMMENT', 'allow'],
      ['APPROVE', 'deny'],
    ]) {
      writeFileSync(join(plain, 'review.json'), JSON.stringify({ event, body: 'x' }));
      assert.equal(verdict(claudeInput(plain, 'Bash', { command })), expected, event);
      assert.equal(verdict(codexInput(plain, 'Bash', { command })), expected, `Codex ${event}`);
    }
  });

  it('does not trust a body file that the command can change before it is sent', () => {
    mkdirSync(join(plain, 'sub'), { recursive: true });
    writeFileSync(join(plain, 'r.json'), JSON.stringify({ event: 'COMMENT' }));
    writeFileSync(join(plain, 'sub', 'r.json'), JSON.stringify({ event: 'APPROVE' }));
    const send = 'gh api repos/o/r/pulls/1/reviews --input r.json';
    for (const command of [
      `cd sub && ${send}`,
      `cp sub/r.json r.json && ${send}`,
      `echo '{"event":"APPROVE"}' > r.json; ${send}`,
      `env -C sub ${send}`,
    ]) {
      assert.equal(verdict(claudeInput(plain, 'Bash', { command })), 'deny', command);
    }
    assert.equal(verdict(claudeInput(plain, 'Bash', { command: send })), 'allow');
  });
});

describe('the Codex role', () => {
  const calls = () => [['Bash', { command: 'ls' }], patch(...add('src/a.txt'))];

  it('is required in a task worktree, and developer passes', () => {
    for (const [tool, input] of calls()) {
      for (const env of [{}, { AI_SDLC_ROLE: 'root' }]) {
        assert.equal(decide(codexInput(wt, tool, input), env), 'deny');
      }
      assert.equal(decide(codexInput(wt, tool, input), { AI_SDLC_ROLE: 'developer' }), 'allow');
    }
  });

  it('is not required outside a task worktree', () => {
    assert.equal(decide(codexInput(plain, 'Bash', { command: 'ls' }), {}), 'allow');
  });
});

describe('a launch value in a Claude Code session', () => {
  it('does not widen the role the roster gives', () => {
    const claude = join(root, 'claude');
    symlinkSync(process.execPath, claude);
    const board = join(root, 'board');
    mkdirSync(board);
    const wrapper = join(root, 'wrapper.mjs');
    writeFileSync(
      wrapper,
      `import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [roster, hook, payload] = process.argv.slice(2);
writeFileSync(roster, JSON.stringify({ schemaVersion: 'v1', sessions: [
  { role: 'executor', name: 'executor-a', pid: process.pid, status: 'running' },
] }));
process.stdout.write(spawnSync('node', [hook], { input: payload, encoding: 'utf-8' }).stdout);
`,
    );
    const call = claudeInput(wt, 'Bash', { command: 'node bin/cli-decisions.mjs answer DEC-1 a' });
    for (const launched of ['planner', 'developer', 'operator-dispatch']) {
      const out = execFileSync(
        claude,
        [wrapper, join(board, 'hierarchy.json'), HOOKS[2], JSON.stringify(call)],
        {
          env: hookEnv({
            CLAUDE_PROJECT_DIR: main,
            AI_SDLC_DISPATCH_BOARD_DIR: board,
            AI_SDLC_HIERARCHY_ROLE: launched,
            AI_SDLC_ROLE: launched,
          }),
          encoding: 'utf-8',
          timeout: 20000,
        },
      );
      assert.match(out, /the executor role may not make this call/, launched);
    }
  });
});

describe('parseToolCall', () => {
  it('turns the recorded patch into one write per touched file', () => {
    const call = parseToolCall(fixture('apply-patch'));
    assert.equal(call.codex, true);
    assert.equal(call.action, 'write');
    assert.equal(call.refusal, null);
    assert.deepEqual(call.paths, [
      '/repo/new.txt',
      '/repo/a.txt',
      '/repo/m.txt',
      '/repo/moved.txt',
      '/repo/d.txt',
    ]);
  });

  it('reads the recorded shell and MCP calls', () => {
    const shell = parseToolCall(fixture('shell'));
    assert.equal(shell.action, 'run');
    assert.match(shell.command, /^echo probe-shell/);
    assert.equal(parseToolCall(fixture('mcp')).refusal, null);
  });

  it('reads Claude Code calls without refusing any', () => {
    const read = parseToolCall(claudeInput('/repo', 'Read', { file_path: '/repo/a' }));
    assert.deepEqual([read.codex, read.action, read.refusal], [false, 'read', null]);
    assert.equal(parseToolCall(claudeInput('/repo', 'Unheard', {})).refusal, null);
    assert.deepEqual(parseToolCall(claudeInput('/repo', 'Write', {})).paths, []);
  });

  it('accepts an end-of-file marker and rejects stray lines', () => {
    assert.ok(parsePatch(patchText(...update('a'), '*** End of File')));
    for (const body of [
      ['+x'],
      ['*** Add File: '],
      ['*** Add File: a', '-x'],
      ['*** Delete File: a', '+x'],
      ['*** Add File: a', '*** Move to: b'],
      ['*** Update File: a', 'stray'],
    ]) {
      assert.equal(parsePatch(patchText(...body)), null, body.join(' | '));
    }
  });

  it('takes a role only from a known launch value', () => {
    assert.deepEqual(launchRoles({ AI_SDLC_ROLE: 'developer', AI_SDLC_HIERARCHY_ROLE: 'x' }), [
      'developer',
    ]);
    assert.deepEqual(launchRoles({}), []);
  });
});
