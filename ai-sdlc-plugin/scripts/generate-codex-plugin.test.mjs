/**
 * AISDLC-1915: the generator of the Codex plugin.
 *
 * Run with: node --test ai-sdlc-plugin/scripts/generate-codex-plugin.test.mjs
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AGENTS_MD,
  AGENTS_MD_LIMIT,
  build,
  codexModels,
  drift,
  FORBIDDEN_IN_SKILLS,
  LEFT_OUT_COMMANDS,
  OUT_DIR,
  write,
} from './generate-codex-plugin.mjs';

const scripts = dirname(fileURLToPath(import.meta.url));
const repo = join(scripts, '..', '..');
const generator = join(scripts, 'generate-codex-plugin.mjs');

const temps = [];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'codex-plugin-'));
  temps.push(dir);
  return dir;
};

/** A copy of the sources only, with its output written. */
function fixture() {
  const root = tempDir();
  for (const rel of ['CLAUDE.md', '.ai-sdlc/model-routing.yaml']) {
    cpSync(join(repo, rel), join(root, rel));
  }
  cpSync(join(repo, 'ai-sdlc-plugin'), join(root, 'ai-sdlc-plugin'), {
    recursive: true,
    filter: (src) => !/[\\/](node_modules|mcp-server|mods)$/.test(src),
  });
  write(root);
  return root;
}

const check = (root) =>
  spawnSync(process.execPath, [generator, '--check', '--root', root], { encoding: 'utf-8' });

function editManifest(root, edit) {
  const path = join(root, 'ai-sdlc-plugin/plugin.json');
  const manifest = JSON.parse(readFileSync(path, 'utf-8'));
  edit(manifest);
  writeFileSync(path, JSON.stringify(manifest, null, 2));
}

const committedSkills = () =>
  readdirSync(join(repo, OUT_DIR, 'skills')).map((name) => ({
    name,
    text: readFileSync(join(repo, OUT_DIR, 'skills', name, 'SKILL.md'), 'utf-8'),
  }));

describe('committed Codex plugin', () => {
  it('is what the generator writes from the sources (--check)', () => {
    const r = check(repo);
    assert.equal(r.status, 0, r.stderr);
  });

  it('every command is generated or left out with a reason', () => {
    const commands = readdirSync(join(repo, 'ai-sdlc-plugin/commands'))
      .filter((f) => f.endsWith('.md'))
      .map((f) => f.slice(0, -3));
    const skills = new Set(committedSkills().map((s) => s.name));
    for (const name of commands) {
      assert.notEqual(skills.has(name), Boolean(LEFT_OUT_COMMANDS[name]), name);
    }
    for (const [name, reason] of Object.entries(LEFT_OUT_COMMANDS)) {
      assert.ok(commands.includes(name), `${name} is listed but is not a command`);
      assert.ok(reason.length > 10, name);
    }
  });

  it('holds the three plugin skills', () => {
    const names = committedSkills().map((s) => s.name);
    for (const name of ['ai-sdlc-governance', 'decision-rubric', 'rfc-oq-walkthrough']) {
      assert.ok(names.includes(name), name);
    }
  });

  it('no skill names a Claude Code tool or CLAUDE_PLUGIN_ROOT', () => {
    for (const { name, text } of committedSkills()) {
      for (const pattern of FORBIDDEN_IN_SKILLS) assert.doesNotMatch(text, pattern, name);
    }
  });

  it('every agent carries the model of its Codex cell', () => {
    const models = codexModels(repo);
    const sources = readdirSync(join(repo, 'ai-sdlc-plugin/agents')).filter((f) =>
      f.endsWith('.md'),
    );
    assert.deepEqual(readdirSync(join(repo, OUT_DIR, 'agents')).sort(), sources.sort());
    for (const f of sources) {
      const text = readFileSync(join(repo, OUT_DIR, 'agents', f), 'utf-8');
      const head = text.split('\n---\n')[0];
      assert.deepEqual(head.match(/^model:.*$/gm), [`model: ${models[f.slice(0, -3)]}`], f);
      assert.doesNotMatch(head, /^harness:/m, f);
    }
  });

  it(`keeps ${AGENTS_MD} below 32 KiB`, () => {
    assert.equal(AGENTS_MD_LIMIT, 32 * 1024);
    assert.ok(Buffer.byteLength(readFileSync(join(repo, AGENTS_MD))) < AGENTS_MD_LIMIT);
  });

  it('every generated file says that it is generated and from what', () => {
    for (const rel of build(repo).keys()) {
      assert.match(readFileSync(join(repo, rel), 'utf-8'), /Generated from \S+ by /, rel);
    }
  });

  it('no generated file is ignored by git, so CI sees what --check compares', () => {
    const r = spawnSync('git', ['check-ignore', '--no-index', '--stdin'], {
      cwd: repo,
      input: [...build(repo).keys()].join('\n'),
      encoding: 'utf-8',
    });
    assert.equal(r.stdout, '');
  });

  // AISDLC-1979: review prompts leave out the body of a linguist-generated file.
  const generatedAttr = (paths) => {
    const r = spawnSync('git', ['check-attr', '-z', '--stdin', 'linguist-generated'], {
      cwd: repo,
      input: paths.join('\0'),
      encoding: 'utf-8',
    });
    assert.equal(r.status, 0, r.stderr);
    const fields = r.stdout.split('\0');
    return Object.fromEntries(paths.map((path, i) => [path, fields[i * 3 + 2]]));
  };

  it('is marked linguist-generated in .gitattributes', () => {
    assert.deepEqual(
      generatedAttr([
        `${OUT_DIR}/plugin.json`,
        `${OUT_DIR}/hooks/lib/tool-call.js`,
        `${OUT_DIR}/.mcp.json`,
        'ai-sdlc-plugin/plugin.json',
      ]),
      {
        [`${OUT_DIR}/plugin.json`]: 'set',
        [`${OUT_DIR}/hooks/lib/tool-call.js`]: 'set',
        [`${OUT_DIR}/.mcp.json`]: 'set',
        'ai-sdlc-plugin/plugin.json': 'unspecified',
      },
    );
  });

  it('no tracked path outside it is marked linguist-generated', () => {
    const ls = spawnSync('git', ['ls-files', '-z'], {
      cwd: repo,
      encoding: 'utf-8',
      maxBuffer: 64 * 1024 * 1024,
    });
    assert.equal(ls.status, 0, ls.stderr);
    const outside = ls.stdout.split('\0').filter((p) => p && !p.startsWith(`${OUT_DIR}/`));
    const marked = Object.entries(generatedAttr(outside)).filter(([, v]) => v !== 'unspecified');
    assert.deepEqual(marked, []);
  });

  it('takes its version from the Claude Code manifest', () => {
    const version = (rel) => JSON.parse(readFileSync(join(repo, rel), 'utf-8')).version;
    assert.equal(
      version(`${OUT_DIR}/.codex-plugin/plugin.json`),
      version('ai-sdlc-plugin/plugin.json'),
    );
  });

  it('registers the guards for every tool name', () => {
    const { hooks } = JSON.parse(readFileSync(join(repo, OUT_DIR, 'hooks/hooks.json'), 'utf-8'));
    assert.deepEqual(Object.keys(hooks), ['PreToolUse', 'SessionStart']);
    assert.ok(Object.values(hooks).every((groups) => groups.every((g) => g.matcher === undefined)));
    // AISDLC-1921: the marker hook of a review proof.
    assert.deepEqual(
      hooks.SessionStart.flatMap((g) => g.hooks.map((h) => h.command.match(/[\w-]+\.sh/)[0])),
      ['codex-session-start.sh'],
    );
    assert.deepEqual(
      hooks.PreToolUse.flatMap((g) => g.hooks.map((h) => h.command.match(/[\w-]+\.sh/)[0])).sort(),
      ['enforce-blocked-actions.sh', 'enforce-role-tools.sh', 'parent-on-main.sh'],
    );
  });

  it('runs the copied guard on recorded Codex input and denies a push to main', () => {
    const cwd = tempDir();
    spawnSync('git', ['init', '-q', cwd]);
    const input = JSON.parse(
      readFileSync(
        join(repo, 'ai-sdlc-plugin/hooks/lib/fixtures/codex/pre-tool-use-shell.json'),
        'utf-8',
      ),
    );
    const env = { ...process.env, CLAUDE_PLUGIN_ROOT: join(repo, OUT_DIR) };
    delete env.CLAUDE_PROJECT_DIR;
    const r = spawnSync('bash', [join(repo, OUT_DIR, 'hooks/enforce-blocked-actions.sh')], {
      input: JSON.stringify({ ...input, cwd, tool_input: { command: 'git push -f origin main' } }),
      encoding: 'utf-8',
      cwd,
      env,
    });
    assert.ok(r.status === 2 || /"permissionDecision":\s*"deny"/.test(r.stdout), r.stderr);
  });
});

describe('drift', () => {
  let root;
  before(() => {
    root = fixture();
  });

  it('writing twice gives no difference', () => {
    assert.deepEqual(write(root), []);
    assert.equal(check(root).status, 0);
  });

  const kinds = {
    command: (r) => appendFileSync(join(r, 'ai-sdlc-plugin/commands/cleanup.md'), '\nmore\n'),
    agent: (r) => appendFileSync(join(r, 'ai-sdlc-plugin/agents/developer.md'), '\nmore\n'),
    skill: (r) =>
      appendFileSync(join(r, 'ai-sdlc-plugin/skills/decision-rubric/SKILL.md'), '\nmore\n'),
    'hook registration': (r) =>
      editManifest(r, (m) => {
        m.hooks.PreToolUse[0].hooks[0].timeout = 7;
      }),
    'left-out hook registration': (r) =>
      editManifest(r, (m) => {
        m.hooks.Stop[0].hooks[0].timeout = 99;
      }),
    'hook script': (r) =>
      appendFileSync(join(r, 'ai-sdlc-plugin/hooks/lib/tool-call.js'), '\n// more\n'),
    'CLAUDE.md': (r) => appendFileSync(join(r, 'CLAUDE.md'), '\nmore\n'),
    'file added by hand': (r) => writeFileSync(join(r, OUT_DIR, 'extra.md'), 'x'),
  };

  for (const [kind, change] of Object.entries(kinds)) {
    it(`--check exits 1 after a change to a ${kind}`, () => {
      const copy = fixture();
      change(copy);
      const r = check(copy);
      assert.equal(r.status, 1, r.stdout);
      assert.match(r.stderr, /drifted: /);
      write(copy);
      assert.equal(check(copy).status, 0);
    });
  }

  it('a new command is drift until it is generated', () => {
    writeFileSync(
      join(root, 'ai-sdlc-plugin/commands/brand-new.md'),
      '---\nname: brand-new\ndescription: x: y\n---\n\nBody.\n',
    );
    assert.deepEqual(drift(root), [`${OUT_DIR}/skills/brand-new/SKILL.md`]);
  });

  it('a release bump changes only files that release-please also writes', () => {
    const copy = fixture();
    editManifest(copy, (m) => {
      m.version = '99.0.0';
      m.runtimeDependencies['@ai-sdlc/pipeline-cli'] = '99.0.0';
    });
    const config = JSON.parse(readFileSync(join(repo, 'release-please-config.json'), 'utf-8'));
    const written = config.packages['ai-sdlc-plugin']['extra-files'].map((f) =>
      f.path.replace(/^\//, ''),
    );
    const changed = drift(copy);
    assert.ok(changed.length > 0);
    for (const rel of changed) assert.ok(written.includes(rel), rel);
  });
});

describe('generation fails', () => {
  const failing = (change, message) => () => {
    const root = fixture();
    change(root);
    assert.throws(() => build(root), message);
    assert.equal(check(root).status, 1);
  };

  it(
    'on a Claude Code tool name in a source skill',
    failing(
      (r) =>
        appendFileSync(
          join(r, 'ai-sdlc-plugin/commands/cleanup.md'),
          '\nAsk with AskUserQuestion.\n',
        ),
      /Codex has no 'AskUserQuestion'/,
    ),
  );

  it(
    'on an unresolved plugin root',
    failing(
      (r) =>
        appendFileSync(
          join(r, 'ai-sdlc-plugin/commands/cleanup.md'),
          '\necho $CLAUDE_PLUGIN_ROOT\n',
        ),
      /CLAUDE_PLUGIN_ROOT/,
    ),
  );

  it(
    'on a hook that is neither a guard nor left out',
    failing(
      (r) =>
        editManifest(r, (m) => {
          m.hooks.PreToolUse.push({
            hooks: [{ type: 'command', command: 'bash "${CLAUDE_PLUGIN_ROOT}/hooks/new.sh"' }],
          });
        }),
      /neither a guard nor left out/,
    ),
  );

  it(
    'when a guard is no longer registered',
    failing(
      (r) =>
        editManifest(r, (m) => {
          m.hooks.PreToolUse = m.hooks.PreToolUse.filter(
            (g) => !g.hooks.some((h) => h.command.includes('enforce-role-tools')),
          );
        }),
      /guard hooks not registered/,
    ),
  );

  it(
    'on an agent with no Codex model',
    failing(
      (r) =>
        writeFileSync(
          join(r, 'ai-sdlc-plugin/agents/nobody.md'),
          '---\nname: nobody\nmodel: haiku\n---\nx\n',
        ),
      /no model in the codex table/,
    ),
  );

  it(
    `when ${AGENTS_MD} would reach 32 KiB`,
    failing(
      (r) => appendFileSync(join(r, 'CLAUDE.md'), 'x'.repeat(AGENTS_MD_LIMIT)),
      /would reach 32768 bytes/,
    ),
  );

  it('leaves the output as it was', () => {
    const root = fixture();
    appendFileSync(join(root, 'CLAUDE.md'), 'x'.repeat(AGENTS_MD_LIMIT));
    assert.throws(() => write(root));
    assert.ok(existsSync(join(root, AGENTS_MD)));
    assert.ok(readFileSync(join(root, AGENTS_MD)).length < AGENTS_MD_LIMIT);
  });
});
