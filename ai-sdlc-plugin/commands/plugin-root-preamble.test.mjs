/**
 * AISDLC-1326 — every command resolves the plugin root with one identical
 * preamble that never falls back to a folder that does not exist.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  readFileSync,
  readdirSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  realpathSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const BLOCK_RE = /^# >>> plugin-root preamble[^\n]*\n[\s\S]*?^# <<< plugin-root preamble$/gm;

const files = readdirSync(DIR)
  .filter((f) => f.endsWith('.md'))
  .map((f) => ({ name: f, body: readFileSync(join(DIR, f), 'utf8') }))
  .filter((f) => f.body.includes('PLUGIN_SCRIPTS_DIR='));

const blocksOf = (body) => body.match(BLOCK_RE) ?? [];
const preamble = blocksOf(files[0].body)[0];

function tmp() {
  return realpathSync(mkdtempSync(join(tmpdir(), 'preamble-')));
}

function run(file, { cwd, home, env = {} }) {
  const script = `${blocksOf(file.body)[0]}\necho "RESOLVED=$PLUGIN_SCRIPTS_DIR"`;
  const e = { PATH: process.env.PATH, HOME: home, ...env };
  return spawnSync('bash', ['-c', script], { cwd, env: e, encoding: 'utf8' });
}

function registry(home, entries) {
  mkdirSync(join(home, '.claude/plugins'), { recursive: true });
  writeFileSync(
    join(home, '.claude/plugins/installed_plugins.json'),
    JSON.stringify({ version: 2, plugins: { 'ai-sdlc@market': entries } }),
  );
}

describe('AISDLC-1326 plugin-root preamble', () => {
  it('covers all ten commands that set PLUGIN_SCRIPTS_DIR', () => {
    // AISDLC-1370: execute.md now calls scripts by one-line ${CLAUDE_PLUGIN_ROOT} paths.
    assert.ok(files.length >= 9);
    for (const f of files) assert.ok(blocksOf(f.body).length >= 1, f.name);
  });

  it('is identical in every command and block', () => {
    for (const f of files) for (const b of blocksOf(f.body)) assert.equal(b, preamble, f.name);
  });

  it('never uses $(pwd)/ai-sdlc-plugin without an existence test', () => {
    for (const f of files) {
      const outside = f.body.replace(BLOCK_RE, '');
      assert.doesNotMatch(outside, /\$\(pwd\)\/ai-sdlc-plugin/, f.name);
    }
    assert.match(preamble, /\[ -n "\$_c" \] && \[ -d "\$_c" \]/);
  });

  it('exits non-zero naming both variables and the registry file when nothing resolves', () => {
    const cwd = tmp();
    const home = tmp();
    registry(home, [{ scope: 'project', projectPath: '/elsewhere', installPath: '/nope' }]);
    for (const f of files) {
      const r = run(f, { cwd, home });
      assert.notEqual(r.status, 0, f.name);
      const out = r.stdout + r.stderr;
      assert.match(out, /CLAUDE_PLUGIN_DIR/);
      assert.match(out, /CLAUDE_PLUGIN_ROOT/);
      assert.match(out, /installed_plugins\.json/);
      assert.doesNotMatch(out, /RESOLVED=/);
    }
  });

  it('prefers the project entry of an ancestor over the user entry and skips missing paths', () => {
    const root = tmp();
    const cwd = join(root, 'a/b');
    mkdirSync(cwd, { recursive: true });
    const proj = join(tmp(), 'proj-plugin');
    const user = join(tmp(), 'user-plugin');
    mkdirSync(proj);
    mkdirSync(user);
    const home = tmp();
    const missing = { scope: 'project', projectPath: cwd, installPath: join(root, 'gone') };
    registry(home, [
      { scope: 'user', installPath: user },
      missing,
      { scope: 'project', projectPath: root, installPath: proj },
    ]);
    const f = files[0];
    assert.match(run(f, { cwd, home }).stdout, new RegExp(`RESOLVED=${proj}/scripts`));
    registry(home, [{ scope: 'user', installPath: user }, missing]);
    assert.match(run(f, { cwd, home }).stdout, new RegExp(`RESOLVED=${user}/scripts`));
  });

  it('resolves ./ai-sdlc-plugin in the monorepo case', () => {
    const cwd = tmp();
    mkdirSync(join(cwd, 'ai-sdlc-plugin/scripts'), { recursive: true });
    const r = run(files[0], { cwd, home: tmp() });
    assert.equal(r.status, 0);
    assert.match(r.stdout, new RegExp(`RESOLVED=${cwd}/ai-sdlc-plugin/scripts`));
  });

  it('CLAUDE_PLUGIN_DIR wins in every command, including init and doctor', () => {
    const cwd = tmp();
    mkdirSync(join(cwd, 'ai-sdlc-plugin/scripts'), { recursive: true });
    const win = tmp();
    const other = tmp();
    for (const f of files) {
      const r = run(f, {
        cwd,
        home: tmp(),
        env: { CLAUDE_PLUGIN_DIR: win, CLAUDE_PLUGIN_ROOT: other },
      });
      assert.match(r.stdout, new RegExp(`RESOLVED=${win}/scripts`), f.name);
    }
    assert.ok(files.some((f) => f.name === 'init.md') && files.some((f) => f.name === 'doctor.md'));
  });
});

describe('AISDLC-1646 reuse-worktree callers', () => {
  it('resolve the pipeline-cli bin in the same shell block and stop when that fails', () => {
    for (const name of ['rebase.md', 'resolve-conflicts.md']) {
      const body = readFileSync(join(DIR, name), 'utf8');
      const block = [...body.matchAll(/^```bash\n([\s\S]*?)^```/gm)]
        .map((m) => m[1])
        .find((b) => b.includes('reuse-worktree "'));
      const plugin = tmp();
      mkdirSync(join(plugin, 'scripts'));
      writeFileSync(join(plugin, 'scripts/resolve-pipeline-cli.sh'), 'exit 1\n');
      const snippet = block.slice(block.indexOf('# >>> plugin-root preamble'));
      const r = spawnSync('bash', ['-c', snippet], {
        cwd: tmp(),
        env: { PATH: process.env.PATH, HOME: tmp(), CLAUDE_PLUGIN_DIR: plugin },
        encoding: 'utf8',
      });
      assert.equal(r.status, 1, name);
      assert.match(r.stderr, /pipeline-cli not found/, name);
      assert.doesNotMatch(block, /:-pipeline-cli\/bin/, name);
    }
  });
});

describe('AISDLC-1367 plugin root through substituted text', () => {
  const AGENTS = join(DIR, '..', 'agents');
  const agentFiles = readdirSync(AGENTS)
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({ name: f, body: readFileSync(join(AGENTS, f), 'utf8') }));
  const commandFiles = readdirSync(DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => ({ name: f, body: readFileSync(join(DIR, f), 'utf8') }));

  it('resolves from substituted ${CLAUDE_PLUGIN_ROOT} text with no env, no registry, adopter cwd', () => {
    const plugin = tmp();
    const cwd = tmp();
    for (const f of files) {
      const body = blocksOf(f.body)[0].replace('"${CLAUDE_PLUGIN_ROOT}"', `"${plugin}"`);
      const r = spawnSync('bash', ['-c', `${body}\necho "RESOLVED=$PLUGIN_SCRIPTS_DIR"`], {
        cwd,
        env: { PATH: process.env.PATH, HOME: tmp() },
        encoding: 'utf8',
      });
      assert.equal(r.status, 0, f.name);
      assert.match(r.stdout, new RegExp(`RESOLVED=${plugin}/scripts`), f.name);
    }
  });

  it('no command or agent uses a form Claude Code does not substitute', () => {
    for (const f of [...commandFiles, ...agentFiles]) {
      const stripped = f.body.replaceAll('${CLAUDE_PLUGIN_ROOT}', '');
      assert.doesNotMatch(stripped, /\$\{CLAUDE_PLUGIN_ROOT:/, f.name);
      assert.doesNotMatch(stripped, /\$CLAUDE_PLUGIN_ROOT/, f.name);
    }
  });

  it('reviewer agents file-test a substituted candidate for resolve-transcript-task-id.sh', () => {
    const reviewers = agentFiles.filter((f) => f.body.includes('resolve-transcript-task-id.sh'));
    assert.equal(reviewers.length, 5);
    const plugin = tmp();
    mkdirSync(join(plugin, 'scripts'));
    writeFileSync(join(plugin, 'scripts/resolve-transcript-task-id.sh'), 'echo ok\n');
    for (const f of reviewers) {
      const block = f.body
        .match(/CANDIDATES=\(\)[\s\S]*?^done$/m)[0]
        .replaceAll('${CLAUDE_PLUGIN_ROOT}', plugin);
      assert.match(block, /-f "\$candidate"/, f.name);
      const r = spawnSync('bash', ['-c', `${block}\necho "R=$RESOLVE_SCRIPT"`], {
        cwd: tmp(),
        env: { PATH: process.env.PATH },
        encoding: 'utf8',
      });
      assert.match(
        r.stdout,
        new RegExp(`R=${plugin}/scripts/resolve-transcript-task-id.sh`),
        f.name,
      );
    }
  });

  it('README and resolve-pipeline-cli.sh no longer claim the variable is always set', () => {
    const readme = readFileSync(join(DIR, '..', 'README.md'), 'utf8');
    const sh = readFileSync(join(DIR, '..', 'scripts/resolve-pipeline-cli.sh'), 'utf8');
    assert.doesNotMatch(readme, /always available/);
    assert.doesNotMatch(sh, /always injected|always set by Claude Code/);
  });
});

describe('AISDLC-1393 operator-run commands never read CLAUDE_PLUGIN_ROOT', () => {
  const ROOT = join(DIR, '..', '..');
  const README = join(DIR, '..', 'README.md');
  const SHELL_FENCE = /^ *```(?:bash|sh|shell|zsh|console)[^\n]*\n([\s\S]*?)^ *```/gm;
  // Claude Code sets the variable only for hook and plugin processes; an operator's shell
  // never has it. The plugin-root preamble is a command-body template, not operator-run.
  const PREAMBLE_RE = /^# >>> plugin-root preamble[\s\S]*?^# <<< plugin-root preamble$/gm;
  const USES_VAR = /\$\{?CLAUDE_PLUGIN_ROOT\b/;

  function markdownUnder(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? markdownUnder(join(dir, e.name))
        : e.name.endsWith('.md')
          ? [join(dir, e.name)]
          : [],
    );
  }

  function offenders(body) {
    return [...body.matchAll(SHELL_FENCE)]
      .map((m) => m[1].replace(PREAMBLE_RE, ''))
      .flatMap((block) => block.split('\n').filter((l) => USES_VAR.test(l)));
  }

  it('flags a fenced shell block that expands $CLAUDE_PLUGIN_ROOT', () => {
    assert.equal(offenders('```bash\nbash "$CLAUDE_PLUGIN_ROOT/x.sh"\n```\n').length, 1);
    assert.equal(offenders('```sh\necho ${CLAUDE_PLUGIN_ROOT}/x\n```\n').length, 1);
    assert.equal(offenders('```json\n{"a": "${CLAUDE_PLUGIN_ROOT}/x"}\n```\n').length, 0);
  });

  it('no fenced shell block in the plugin README or docs/ uses it', () => {
    for (const file of [README, ...markdownUnder(join(ROOT, 'docs'))]) {
      assert.deepEqual(offenders(readFileSync(file, 'utf8')), [], file);
    }
  });

  it('the README recovery command reaches install-runtime-deps.sh from a plain terminal', () => {
    const readme = readFileSync(README, 'utf8');
    const block = [...readme.matchAll(SHELL_FENCE)]
      .map((m) => m[1])
      .find((b) => b.includes('install-runtime-deps.sh') && b.includes('--force'));
    assert.ok(block, 'recovery block present');
    const plugin = join(tmp(), 'ai-sdlc-plugin');
    mkdirSync(join(plugin, 'scripts'), { recursive: true });
    writeFileSync(join(plugin, 'scripts/install-runtime-deps.sh'), 'echo "REACHED $*"\n');
    const cwd = tmp();
    const home = tmp();
    registry(home, [{ scope: 'project', projectPath: cwd, installPath: plugin }]);
    const r = spawnSync('bash', ['-c', block], {
      cwd,
      env: { PATH: process.env.PATH, HOME: home },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), `REACHED ${plugin} --force`);
  });
});
