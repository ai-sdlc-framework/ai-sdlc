#!/usr/bin/env node
/**
 * AISDLC-1915 (RFC-0074): write the Codex plugin from the Claude Code plugin.
 *
 * `ai-sdlc-plugin/` and `CLAUDE.md` are the only sources. The output is the
 * folder `codex-plugin/` and the file `AGENTS.md`; neither is edited by hand.
 *
 * In a source prompt, text between `<!-- claude-code -->` and
 * `<!-- /claude-code -->` names a Claude Code tool and is left out for Codex.
 *
 * Usage:
 *   node ai-sdlc-plugin/scripts/generate-codex-plugin.mjs          # write
 *   node ai-sdlc-plugin/scripts/generate-codex-plugin.mjs --check  # exit 1 on drift
 *   ... --root <dir>   repository root (default: the one holding this script)
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load as loadYaml } from 'js-yaml';

export const OUT_DIR = 'codex-plugin';
export const AGENTS_MD = 'AGENTS.md';
/** Codex reads project rules up to this many bytes. */
export const AGENTS_MD_LIMIT = 32 * 1024;

const SOURCE = 'ai-sdlc-plugin';
const GENERATOR = `${SOURCE}/scripts/generate-codex-plugin.mjs`;

const RETIRED = 'retired (AISDLC-763); it only points at cli-hierarchy';
const HIERARCHY = 'drives the session hierarchy, which RFC-0074 leaves out';

export const LEFT_OUT_COMMANDS = Object.freeze({
  'dispatch-worker': RETIRED,
  'execute-parallel': RETIRED,
  'execute-parallel-status': RETIRED,
  'execute-parallel-cleanup': RETIRED,
  'orchestrator-tick': RETIRED,
  hierarchy: HIERARCHY,
  planner: HIERARCHY,
  'operator-dispatch': HIERARCHY,
  executor: HIERARCHY,
});

/** Commands whose Codex skill has a source of its own: Codex does them in another way. */
export const CODEX_SOURCES = Object.freeze({
  execute: 'codex-skills/execute.md',
});

/** PreToolUse hooks that refuse a call. Codex runs them for every tool name. */
export const GUARD_HOOKS = Object.freeze([
  'enforce-blocked-actions.sh',
  'enforce-role-tools.sh',
  'parent-on-main.sh',
]);

/** A guard only Codex has: the marker a review proof needs (AISDLC-1921). */
export const SESSION_HOOK = 'codex-session-start.sh';

const CONTEXT = 'adds context, refuses no tool call';
const RECORD = 'records or reports, refuses no tool call';

export const LEFT_OUT_HOOKS = Object.freeze({
  'session-start.sh': CONTEXT,
  'subagent-start.sh': CONTEXT,
  'context-surface.sh': CONTEXT,
  'check-plugin-version.sh': 'checks the Claude Code marketplace install',
  'usage-ingest.sh': RECORD,
  'context-warn.sh': RECORD,
  'context-budget.sh': RECORD,
  'recommendation-gate.sh': 'reads a Claude Code transcript',
  'question-gate.sh': 'guards AskUserQuestion, which Codex does not have',
  'question-label.sh': 'guards AskUserQuestion, which Codex does not have',
  'format-on-write.sh': 'formats files, refuses no tool call',
  'collect-tool-sequence.sh': RECORD,
  'redact-output.sh': 'replaces Claude Code tool output, refuses no tool call',
  'permission-check.sh': 'answers the permission prompt of Claude Code and hierarchy executors',
});

/** What a generated skill must never contain. */
export const FORBIDDEN_IN_SKILLS = Object.freeze([
  /CLAUDE_PLUGIN_ROOT/,
  /AskUserQuestion/,
  /\bsubagent_type\b/,
  /\bAgent\(/,
  /\bAgent\b`? (tool|call)\b/,
  /\b(Task|Skill|Read|Write|Edit|Bash|Grep|Glob) tool\b/,
  /`(Agent|Explore|Glob|Grep|Read|Edit|Write|Bash)`/,
  /\b(MultiEdit|NotebookEdit|TodoWrite|ExitPlanMode|EnterPlanMode|WebFetch|WebSearch)\b/,
  /\b(ToolSearch|SendMessage|SlashCommand|BashOutput|ScheduleWakeup)\b/,
  /mcp__plugin_/,
]);

const PREAMBLE = /# >>> plugin-root preamble\n[\s\S]*?# <<< plugin-root preamble/g;

const CODEX_PREAMBLE = [
  '# >>> plugin-root preamble',
  'unset PLUGIN_SCRIPTS_DIR',
  '[ -n "${AI_SDLC_PLUGIN_DIR:-}" ] && [ -d "$AI_SDLC_PLUGIN_DIR/scripts" ] && PLUGIN_SCRIPTS_DIR="$AI_SDLC_PLUGIN_DIR/scripts"',
  '[ -n "${PLUGIN_SCRIPTS_DIR:-}" ] || { echo "ERROR: plugin not found: export AI_SDLC_PLUGIN_DIR, the folder two levels above this SKILL.md" >&2; exit 1; }',
  '# <<< plugin-root preamble',
].join('\n');

const read = (root, rel) => readFileSync(join(root, rel), 'utf-8');

const list = (root, rel, filter) => readdirSync(join(root, rel)).filter(filter).sort();

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

const note = (from) => `Generated from ${from} by ${GENERATOR}. Do not edit.`;

function frontmatter(content, rel) {
  const match = content.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) throw new Error(`${rel}: no frontmatter`);
  return { head: match[1], body: content.slice(match[0].length) };
}

/** One top-level frontmatter value. Claude Code accepts values that are not strict YAML. */
function headValue(head, key) {
  const match = head.match(new RegExp(`^${key}:.*(\\n[ \\t]+.*)*`, 'm'));
  if (!match) return null;
  try {
    const value = loadYaml(match[0])[key];
    if (typeof value === 'string') return value.trim();
  } catch {
    // fall through to the raw text
  }
  return match[0].slice(key.length + 1).trim();
}

/** Text for Codex: Claude-only spans, Claude MCP tool names and the plugin variable go. */
function neutral(text) {
  return text
    .replace(/<!-- claude-code -->[\s\S]*?<!-- \/claude-code -->/g, '')
    .replace(PREAMBLE, () => CODEX_PREAMBLE)
    .replaceAll('${CLAUDE_PLUGIN_ROOT}', '${AI_SDLC_PLUGIN_DIR}')
    .replace(
      /`?mcp__(?:plugin_ai-sdlc_)?(ai-sdlc|backlog)__(\w+)`?/g,
      (_, server, tool) => `\`${tool}\` (MCP server \`${server}\`)`,
    );
}

function codexNotes(body, { hint, agents }) {
  const notes = [];
  if (body.includes('$ARGUMENTS')) {
    notes.push(
      `\`$ARGUMENTS\` below is the text given with this skill${hint ? ` (${hint})` : ''}. Set it as a shell variable in the same call as a block that reads it.`,
    );
  }
  if (body.includes('AI_SDLC_PLUGIN_DIR')) {
    notes.push(
      'Before a shell block, in the same call, `export AI_SDLC_PLUGIN_DIR=<plugin folder>`: the folder two levels above this SKILL.md.',
    );
  }
  if (/\/ai-sdlc [a-z]/.test(body)) {
    notes.push('`/ai-sdlc <name>` means the skill `ai-sdlc:<name>`.');
  }
  const named = agents.filter((a) => new RegExp(`\`${a}\`|\\b${a} (sub)?agent\\b`).test(body));
  if (named.length > 0) {
    notes.push(
      `The plugin's agents are not Codex agents. To start ${named.map((a) => `\`${a}\``).join(', ')}, run one \`codex exec\` for it: the prompt is the body of \`<plugin folder>/agents/<name>.md\` followed by the task text, \`-m\` is the \`model:\` of that file, \`-C\` is the worktree, and \`AI_SDLC_ROLE=developer\` is set on the command for an agent that changes files. To commit in a linked worktree it also needs \`--add-dir <repo>/.git --add-dir <repo>/.git/worktrees/<name>\`. Its sandbox has no network, so do the push yourself after it returns.`,
    );
  }
  return notes.length > 0 ? `## In Codex\n\n${notes.map((n) => `- ${n}`).join('\n')}\n\n` : '';
}

function skill(root, rel, name, agents) {
  const { head, body } = frontmatter(read(root, rel), rel);
  const description = headValue(head, 'description');
  if (!description) throw new Error(`${rel}: no description`);
  const text = neutral(body);
  const out = [
    '---',
    `name: ${name}`,
    `description: ${JSON.stringify(neutral(description))}`,
    '---',
    '',
    `<!-- ${note(rel)} -->`,
    '',
    codexNotes(text, { hint: headValue(head, 'argument-hint'), agents }) + text.replace(/^\n+/, ''),
  ].join('\n');
  const found = FORBIDDEN_IN_SKILLS.map((re) => out.match(re)?.[0]).filter(Boolean);
  if (found.length > 0) {
    throw new Error(
      `${rel}: Codex has no ${found.map((f) => `'${f}'`).join(', ')}. Word the source so both CLIs can follow it, or put the Claude Code part between <!-- claude-code --> and <!-- /claude-code -->.`,
    );
  }
  return out;
}

/** The Codex model of each agent: the wildcard cell of the codex table (AISDLC-1917). */
export function codexModels(root) {
  const table = loadYaml(read(root, '.ai-sdlc/model-routing.yaml'));
  return Object.fromEntries(
    Object.entries(table?.codex?.cells ?? {}).map(([role, cell]) => [role, cell?.['*']?.model]),
  );
}

/** An agent reaches Codex as a prompt the pipeline passes in (AISDLC-1914). */
function agent(root, rel, name, models) {
  const { head, body } = frontmatter(read(root, rel), rel);
  const model = models[name];
  if (!model) throw new Error(`${rel}: no model in the codex table of .ai-sdlc/model-routing.yaml`);
  const kept = head
    .split('\n')
    .filter((line) => !/^harness:/.test(line))
    .map((line) => (/^model:/.test(line) ? `model: ${model}` : line));
  if (!kept.includes(`model: ${model}`)) kept.push(`model: ${model}`);
  return `---\n${kept.join('\n')}\n---\n\n<!-- ${note(rel)} -->\n${neutral(body)}`;
}

function mcpServers(manifest) {
  const servers = {};
  for (const [name, server] of Object.entries(manifest.mcpServers ?? {})) {
    // Codex expands no variable in `args`; with `cwd: "."` the server starts in the plugin folder.
    const args = server.args.map((a) => a.replace('${CLAUDE_PLUGIN_ROOT}/', './'));
    if (args.some((a) => a.includes('${'))) {
      throw new Error(`mcpServers.${name}: Codex cannot expand a variable in args`);
    }
    servers[name] = {
      command: server.command,
      args,
      cwd: '.',
      env_vars: ['AI_SDLC_PROJECT_ROOT', 'AI_SDLC_ACTIVE_TASK_ID', 'CODEX_HOME'],
      startup_timeout_sec: 300,
    };
  }
  return servers;
}

/**
 * The guard registrations. Codex gets no matcher: a hook that is not started
 * refuses nothing (AISDLC-1916). The source hash makes any change to any
 * registration visible to `--check`.
 */
function hooksFile(manifest) {
  const guards = new Map();
  for (const [event, groups] of Object.entries(manifest.hooks ?? {})) {
    for (const hook of groups.flatMap((g) => g.hooks)) {
      const script = hook.command.match(/hooks\/([\w-]+\.sh)/)?.[1];
      if (GUARD_HOOKS.includes(script)) {
        if (event === 'PreToolUse') {
          const { if: _claudeOnly, ...entry } = hook;
          if (!guards.has(script)) guards.set(script, entry);
        }
      } else if (!LEFT_OUT_HOOKS[script]) {
        throw new Error(
          `hook registration on ${event} is neither a guard nor left out: ${hook.command}`,
        );
      }
    }
  }
  const missing = GUARD_HOOKS.filter((g) => !guards.has(g));
  if (missing.length > 0) throw new Error(`guard hooks not registered: ${missing.join(', ')}`);
  const hash = createHash('sha256').update(JSON.stringify(manifest.hooks)).digest('hex');
  return json({
    description: `${note(`${SOURCE}/plugin.json`)} Source hooks ${hash.slice(0, 16)}.`,
    hooks: {
      PreToolUse: [{ hooks: [...guards.values()] }],
      SessionStart: [
        {
          hooks: [
            { type: 'command', command: `bash "\${CLAUDE_PLUGIN_ROOT}/hooks/${SESSION_HOOK}"` },
          ],
        },
      ],
    },
  });
}

function withHeader(content, rel) {
  const line = `${rel.endsWith('.sh') ? '#' : '//'} ${note(rel)}\n`;
  if (!content.startsWith('#!')) return line + content;
  const end = content.indexOf('\n') + 1;
  return content.slice(0, end) + line + content.slice(end);
}

/** The scripts the guards, the MCP launcher and the skills run, copied unchanged. */
function copies(root) {
  const skip = new Set(['generate-codex-plugin.mjs', 'sync-prompt-rules.mjs']);
  const dirs = ['hooks', 'hooks/lib', 'scripts', 'scripts/lib'];
  const found = dirs.flatMap((dir) =>
    list(
      root,
      `${SOURCE}/${dir}`,
      (f) => /\.(sh|js|mjs|ts)$/.test(f) && !/\.test\.(mjs|js|ts)$/.test(f) && !skip.has(f),
    ).map((f) => `${dir}/${f}`),
  );
  // The one file of hooks/hierarchy/ that a hook library loads; the rest are Claude Code mods.
  return [...found, 'hooks/hierarchy/work-item-id.ts'].map((f) => [f, `${SOURCE}/${f}`]);
}

function agentsMd(root) {
  const text = [
    `<!-- ${note('CLAUDE.md')} -->`,
    '',
    'These are the project rules for Codex. Path-bound rules are in `.claude/rules/*.md`: read the ones that match a file before you change it.',
    '',
    read(root, 'CLAUDE.md'),
  ].join('\n');
  if (Buffer.byteLength(text) >= AGENTS_MD_LIMIT) {
    throw new Error(`${AGENTS_MD} would reach ${AGENTS_MD_LIMIT} bytes; shorten CLAUDE.md`);
  }
  return text;
}

/** Every generated file: path relative to the repository root, and its content. */
export function build(root) {
  const manifest = JSON.parse(read(root, `${SOURCE}/plugin.json`));
  const from = note(`${SOURCE}/plugin.json`);
  const files = new Map();
  const add = (rel, content) => files.set(`${OUT_DIR}/${rel}`, content);

  add(
    '.codex-plugin/plugin.json',
    json({
      _generated: from,
      name: manifest.name,
      version: manifest.version,
      description: manifest.description.replace('Claude Code', 'Codex'),
      author: manifest.author,
      homepage: manifest.homepage,
      repository: manifest.repository,
      license: manifest.license,
      keywords: manifest.keywords,
      skills: './skills/',
      mcpServers: './.mcp.json',
      hooks: './hooks/hooks.json',
    }),
  );
  // Read by install-runtime-deps.sh, which the MCP launcher runs.
  add(
    'plugin.json',
    json({
      _generated: from,
      name: manifest.name,
      version: manifest.version,
      runtimeDependencies: manifest.runtimeDependencies,
    }),
  );
  add('.mcp.json', json({ _generated: from, mcpServers: mcpServers(manifest) }));
  add('hooks/hooks.json', hooksFile(manifest));

  const md = (f) => f.endsWith('.md');
  const agents = list(root, `${SOURCE}/agents`, md).map((f) => f.slice(0, -3));
  const models = codexModels(root);
  for (const name of agents) {
    add(`agents/${name}.md`, agent(root, `${SOURCE}/agents/${name}.md`, name, models));
  }
  for (const f of list(root, `${SOURCE}/commands`, md)) {
    const name = f.slice(0, -3);
    if (LEFT_OUT_COMMANDS[name]) continue;
    const source = CODEX_SOURCES[name] ?? `commands/${f}`;
    add(`skills/${name}/SKILL.md`, skill(root, `${SOURCE}/${source}`, name, agents));
  }
  const isSkill = (d) => existsSync(join(root, SOURCE, 'skills', d, 'SKILL.md'));
  for (const name of list(root, `${SOURCE}/skills`, isSkill)) {
    if (files.has(`${OUT_DIR}/skills/${name}/SKILL.md`)) {
      throw new Error(`a command and a skill are both named ${name}`);
    }
    add(`skills/${name}/SKILL.md`, skill(root, `${SOURCE}/skills/${name}/SKILL.md`, name, agents));
  }
  for (const [rel, source] of copies(root)) add(rel, withHeader(read(root, source), source));

  files.set(AGENTS_MD, agentsMd(root));
  return files;
}

/** Files under the output folder, without what a run installs there. */
function existing(root, rel = OUT_DIR) {
  if (!existsSync(join(root, rel))) return [];
  return readdirSync(join(root, rel)).flatMap((name) => {
    if (name === 'node_modules' || name.startsWith('.ai-sdlc')) return [];
    const child = `${rel}/${name}`;
    return statSync(join(root, child)).isDirectory() ? existing(root, child) : [child];
  });
}

/** Paths that differ from what the sources give now. */
export function drift(root, files = build(root)) {
  const changed = [...files]
    .filter(([rel, content]) => !existsSync(join(root, rel)) || read(root, rel) !== content)
    .map(([rel]) => rel);
  return [...changed, ...existing(root).filter((rel) => !files.has(rel))].sort();
}

export function write(root) {
  const files = build(root);
  const changed = drift(root, files);
  for (const rel of changed) {
    const path = join(root, rel);
    if (!files.has(rel)) {
      rmSync(path);
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, files.get(rel), { mode: rel.endsWith('.sh') ? 0o755 : 0o644 });
  }
  return changed;
}

function main(argv) {
  const at = argv.indexOf('--root');
  const root = resolve(
    at >= 0 ? argv[at + 1] : join(dirname(fileURLToPath(import.meta.url)), '..', '..'),
  );
  try {
    if (argv.includes('--check')) {
      const changed = drift(root);
      for (const rel of changed) console.error(`drifted: ${rel}`);
      if (changed.length > 0) console.error(`run: node ${GENERATOR}`);
      return changed.length > 0 ? 1 : 0;
    }
    for (const rel of write(root)) console.log(`updated: ${rel}`);
    return 0;
  } catch (err) {
    console.error(`generate-codex-plugin: ${err.message}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
