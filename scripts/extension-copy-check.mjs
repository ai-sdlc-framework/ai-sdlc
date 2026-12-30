#!/usr/bin/env node
/**
 * Which copy of a name does a real `claude` session load? (AISDLC-1909, RFC-0073 OQ-5.)
 *
 *   node scripts/extension-copy-check.mjs [--claude <command>] [--keep]
 *
 * Each case gets a fresh temporary folder with its own project, HOME and Claude Code folder, puts
 * one harmless item of each kind in two places, starts the real `claude` command against a local
 * stand-in for the API (no login, no model, no cost) and reads what the session loaded. The real
 * `~/.claude` is never written: the script compares it before and after and fails when it differs.
 *
 * The output goes into `pipeline-cli/src/hierarchy/extension-rules.ts` by hand. A person starts
 * this; it is not a CI job.
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const CLAUDE = args.includes('--claude') ? args[args.indexOf('--claude') + 1] : 'claude';
const KEEP = args.includes('--keep');

/** The places a test of extensions could touch in the real user folder. */
const GUARDED = ['CLAUDE.md', 'settings.json', 'settings.local.json', 'agents', 'commands'].concat([
  'skills',
  'rules',
  'hooks',
  'plugins/installed_plugins.json',
  'plugins/known_marketplaces.json',
]);

/** Names, link targets and content of every guarded file, as one hash. */
function fingerprint(dir) {
  const hash = createHash('sha256');
  let files = 0;
  const visit = (file) => {
    let stat;
    try {
      stat = lstatSync(file);
    } catch {
      return;
    }
    hash.update(`${file}\0`);
    if (stat.isSymbolicLink()) hash.update(readlinkSync(file));
    else if (stat.isDirectory()) {
      for (const name of readdirSync(file).sort()) visit(path.join(file, name));
    } else {
      files += 1;
      hash.update(readFileSync(file));
    }
  };
  for (const entry of GUARDED) visit(path.join(dir, entry));
  return { sha256: hash.digest('hex'), files };
}

// ── The stand-in API ────────────────────────────────────────────────────────

function sse(res, type, data) {
  res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
}

/** Answers every message with "ok" and keeps what the session sent. */
function startApi(seen) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"input_tokens":1}');
        return;
      }
      seen.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const usage = { input_tokens: 1, output_tokens: 1 };
      sse(res, 'message_start', {
        message: {
          id: 'msg',
          type: 'message',
          role: 'assistant',
          model: 'stand-in',
          content: [],
          stop_reason: null,
          usage,
        },
      });
      sse(res, 'content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      sse(res, 'content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'ok' } });
      sse(res, 'content_block_stop', { index: 0 });
      sse(res, 'message_delta', { delta: { stop_reason: 'end_turn' }, usage });
      sse(res, 'message_stop', {});
      res.end();
    });
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

// ── The fixture ─────────────────────────────────────────────────────────────

function put(file, content) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
}

const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});

const markdown = (name, mark) =>
  `---\nname: ${name}\ndescription: ${mark} harmless test item\n---\n${mark}\n`;

/** An MCP server that records that it started and offers no tool. */
const MCP_SERVER = `
import { appendFileSync } from 'node:fs';
appendFileSync(process.argv[2], 'mcp ' + process.argv[3] + '\\n');
let buffer = '';
process.stdin.on('data', (data) => {
  buffer += data;
  for (let end; (end = buffer.indexOf('\\n')) >= 0; buffer = buffer.slice(end + 1)) {
    const line = buffer.slice(0, end);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (message.id === undefined) continue;
    const result = message.method === 'initialize'
      ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} },
          serverInfo: { name: 'dup', version: '1' } }
      : message.method === 'tools/list' ? { tools: [] } : {};
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n');
  }
});
`;

const PLUGIN = 'plg';

function sandbox() {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'extension-copy-')));
  const home = path.join(base, 'home');
  const box = {
    base,
    home,
    config: path.join(home, '.claude'),
    project: path.join(base, 'project'),
    marks: path.join(base, 'marks'),
    server: path.join(base, 'mcp-server.mjs'),
  };
  mkdirSync(box.config, { recursive: true });
  mkdirSync(path.join(box.project, '.claude'), { recursive: true });
  put(box.server, MCP_SERVER);
  put(box.marks, '');
  return box;
}

const serverOf = (box, mark) => ({
  command: process.execPath,
  args: [box.server, box.marks, mark],
});

const hooksOf = (box, mark) => ({
  SessionStart: [
    { hooks: [{ type: 'command', command: `echo 'hook ${mark}' >> '${box.marks}'` }] },
  ],
});

/** The `.claude` folder of the project or the user, or a plugin's root. */
const folderOf = (box, where) =>
  where === 'user' ? box.config : path.join(box.project, '.claude');

const itemFiles = (dir) => ({
  skill: path.join(dir, 'skills', 'dupskill'),
  command: path.join(dir, 'commands', 'dupcmd.md'),
  agent: path.join(dir, 'agents', 'dupagent.md'),
});

function writeMarkdownItems(dir, mark) {
  const files = itemFiles(dir);
  put(path.join(files.skill, 'SKILL.md'), markdown('dupskill', mark));
  put(files.command, markdown('dupcmd', mark));
  put(files.agent, markdown('dupagent', mark));
}

/** One item of each kind in the project or the user folder. */
function writeCopy(box, where, mark) {
  const dir = folderOf(box, where);
  writeMarkdownItems(dir, mark);
  put(where === 'user' ? path.join(dir, 'CLAUDE.md') : path.join(box.project, 'CLAUDE.md'), mark);
  const settings = path.join(dir, 'settings.json');
  put(settings, { ...readJson(settings), hooks: hooksOf(box, mark) });
  if (where === 'user') {
    const file = path.join(box.config, '.claude.json');
    put(file, { ...readJson(file), mcpServers: { dupmcp: serverOf(box, mark) } });
  } else {
    put(path.join(box.project, '.mcp.json'), { mcpServers: { dupmcp: serverOf(box, mark) } });
  }
}

/** A marketplace folder holding one plugin with one item of each kind. */
function writeMarketplace(box, name, mark) {
  const dir = path.join(box.base, name);
  const root = path.join(dir, PLUGIN);
  put(path.join(dir, '.claude-plugin', 'marketplace.json'), {
    name,
    owner: { name: 'test' },
    plugins: [{ name: PLUGIN, source: `./${PLUGIN}` }],
  });
  put(path.join(root, '.claude-plugin', 'plugin.json'), { name: PLUGIN, version: '1.0.0' });
  writeMarkdownItems(root, mark);
  put(path.join(root, 'hooks', 'hooks.json'), { hooks: hooksOf(box, mark) });
  put(path.join(root, '.mcp.json'), { mcpServers: { dupmcp: serverOf(box, mark) } });
  return dir;
}

function environment(box, port) {
  return {
    PATH: process.env.PATH,
    HOME: box.home,
    CLAUDE_CONFIG_DIR: box.config,
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
    // Not a key: the stand-in reads none, and no login of this machine is used.
    ANTHROPIC_API_KEY: 'stand-in',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
}

function claude(box, port, argv) {
  return new Promise((done, fail) => {
    const child = spawn(CLAUDE, argv, {
      cwd: box.project,
      env: environment(box, port),
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 90_000,
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', fail);
    child.on('close', (code) =>
      code === 0 ? done(out) : fail(new Error(`claude ${argv.join(' ')}: ${code} ${err || out}`)),
    );
  });
}

/** Installs the plugin of a marketplace folder; returns the folder Claude Code loads it from. */
async function install(box, port, marketplace, scope) {
  const id = `${PLUGIN}@${path.basename(marketplace)}`;
  await claude(box, port, ['plugin', 'marketplace', 'add', marketplace]);
  await claude(box, port, ['plugin', 'install', id, '--scope', scope]);
  const installed = readJson(path.join(box.config, 'plugins', 'installed_plugins.json'));
  return installed.plugins[id][0].installPath;
}

// ── One session ─────────────────────────────────────────────────────────────

/** Every string of a JSON value. */
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) strings(inner, out);
  }
  return out;
}

/** The newest `skill_listing` of the sandbox's one session. */
function skillListing(box) {
  const projects = path.join(box.config, 'projects');
  let listing = '';
  for (const dir of readdirSync(projects)) {
    for (const name of readdirSync(path.join(projects, dir))) {
      if (!name.endsWith('.jsonl')) continue;
      for (const line of readFileSync(path.join(projects, dir, name), 'utf8').split('\n')) {
        if (!line.includes('skill_listing')) continue;
        const { attachment } = JSON.parse(line);
        if (attachment?.type === 'skill_listing') listing = attachment.content;
      }
    }
  }
  return listing;
}

async function session(box, port, seen) {
  seen.length = 0;
  const out = await claude(box, port, [
    '-p',
    'hello',
    '--output-format',
    'stream-json',
    '--verbose',
  ]);
  const init = out
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .find((e) => e.subtype === 'init');
  const request = seen.flatMap((body) => strings(JSON.parse(body))).join('\n');
  return {
    version: init.claude_code_version,
    listing: skillListing(box),
    request,
    servers: init.mcp_servers.map((s) => s.name),
    marks: readFileSync(box.marks, 'utf8').split('\n').filter(Boolean),
  };
}

// ── What a session loaded ───────────────────────────────────────────────────

/** The `- name: description` lines of one name, with or without the plugin's prefix. */
function lines(text, name) {
  const wanted = new RegExp(`^- ((?:${PLUGIN}:)?${name})(?::|$)(.*)$`, 'gm');
  return [...new Set([...text.matchAll(wanted)].map((m) => `${m[1]}${m[2]}`))];
}

const markIn = (line) => /COPY-([a-z]+)/.exec(line)?.[1];

/**
 * The result for two copies, from the copies the session loaded. `loaded` names them by source.
 * One load whose source cannot be told (the same text under one name) is `not known`.
 */
function resultOf(loaded, both = 'loads beside it') {
  if (loaded.length === 2) return { result: both };
  if (loaded.length === 1 && loaded[0]) return { result: 'replaces', winner: loaded[0] };
  return { result: 'not known' };
}

/** For a Markdown item, the listing's names tell the copies apart, else the text's mark. */
function loadedItems(found, [first, second], sameText) {
  return found.map((line) => {
    if (second === 'plugin') return line.startsWith(`${PLUGIN}:`) ? 'plugin' : first;
    return sameText ? undefined : markIn(line);
  });
}

function markdownResults(seen, pair, sameText) {
  const out = {};
  for (const [kind, name, text] of [
    ['skill', 'dupskill', seen.listing],
    ['command', 'dupcmd', seen.listing],
    ['agent', 'dupagent', seen.request],
  ]) {
    const found = lines(text, name);
    out[kind] = { ...resultOf(loadedItems(found, pair, sameText)), saw: found };
  }
  return out;
}

function hookAndServerResults(seen, [first, second], sameText) {
  const hooks = seen.marks.filter((m) => m.startsWith('hook ')).map(markIn);
  const servers = seen.marks.filter((m) => m.startsWith('mcp ')).map(markIn);
  // The same text runs under one mark; the server's name still tells a plugin's apart.
  const serverSource = (name) => (name.startsWith('plugin:') ? 'plugin' : first);
  return {
    hook: {
      ...resultOf(sameText && hooks.length === 1 ? [undefined] : hooks, 'runs twice'),
      saw: seen.marks.filter((m) => m.startsWith('hook ')),
    },
    mcp: {
      ...resultOf(
        second === 'plugin' || !sameText
          ? sameText
            ? seen.servers.map(serverSource)
            : servers
          : servers.map(() => undefined),
        'loads beside it',
      ),
      saw: seen.servers,
    },
  };
}

// ── The cases ───────────────────────────────────────────────────────────────

const PAIRS = [
  ['project', 'user'],
  ['project', 'plugin'],
  ['user', 'plugin'],
];

/**
 * `copy`: two files with different text. `same`: two files with the same text. `link`: the first
 * place links to the second's item; for a plugin, into the marketplace folder, which is what a
 * session loads. `cache-link`: it links to the installed copy under `plugins/cache` instead.
 */
const FORMS = ['copy', 'same', 'link', 'cache-link'];

async function pairCase(port, seen, pair, form) {
  const [first, second] = pair;
  const box = sandbox();
  try {
    const sameText = form === 'same';
    const linked = form === 'link' || form === 'cache-link';
    const markOf = (where) => `COPY-${sameText ? 'same' : where}`;
    let target = folderOf(box, second);
    if (second === 'plugin') {
      const marketplace = writeMarketplace(box, 'mkt', markOf('plugin'));
      const installed = await install(box, port, marketplace, 'user');
      target = form === 'cache-link' ? installed : path.join(marketplace, PLUGIN);
    } else {
      writeCopy(box, second, markOf(second));
    }
    if (linked) {
      const from = itemFiles(folderOf(box, first));
      for (const [kind, to] of Object.entries(itemFiles(target))) {
        mkdirSync(path.dirname(from[kind]), { recursive: true });
        symlinkSync(to, from[kind]);
      }
      if (second === 'user') {
        symlinkSync(path.join(box.config, 'CLAUDE.md'), path.join(box.project, 'CLAUDE.md'));
      }
    } else {
      writeCopy(box, first, markOf(first));
    }
    const settings = path.join(box.project, '.claude', 'settings.json');
    put(settings, { ...readJson(settings), enableAllProjectMcpServers: true });

    const loaded = await session(box, port, seen);
    const results = markdownResults(loaded, pair, sameText || linked);
    if (!linked) Object.assign(results, hookAndServerResults(loaded, pair, sameText));
    if (second === 'user') {
      const found = [...new Set([...loaded.request.matchAll(/COPY-[a-z]+/g)].map(String))];
      const rules = found.filter((m) => m === 'COPY-user' || m === 'COPY-project');
      results.rule = {
        ...resultOf(sameText || linked ? [] : rules.map(markIn)),
        saw: found,
      };
    }
    return { pair: pair.join('+'), form, version: loaded.version, results, box: box.base };
  } finally {
    if (!KEEP) rmSync(box.base, { recursive: true, force: true });
  }
}

/** A skill and a command of one name, each in the project or the user folder. */
async function skillCommandCase(port, seen, skillIn, commandIn) {
  const box = sandbox();
  try {
    const skill = path.join(folderOf(box, skillIn), 'skills', 'dupname', 'SKILL.md');
    put(skill, markdown('dupname', 'COPY-skill'));
    put(
      path.join(folderOf(box, commandIn), 'commands', 'dupname.md'),
      markdown('dupname', 'COPY-command'),
    );
    const loaded = await session(box, port, seen);
    const found = lines(loaded.listing, 'dupname');
    const { result, winner } = resultOf(found.map(markIn));
    return { skillIn, commandIn, result, winner, saw: found };
  } finally {
    if (!KEEP) rmSync(box.base, { recursive: true, force: true });
  }
}

/** Every place of a rule file, one copy each: which of them a session reads at its start. */
async function rulesCase(port, seen) {
  const box = sandbox();
  try {
    const files = {
      'user CLAUDE.md': path.join(box.config, 'CLAUDE.md'),
      'user rule': path.join(box.config, 'rules', 'dup.md'),
      'project CLAUDE.md': path.join(box.project, 'CLAUDE.md'),
      'project .claude/CLAUDE.md': path.join(box.project, '.claude', 'CLAUDE.md'),
      'project CLAUDE.local.md': path.join(box.project, 'CLAUDE.local.md'),
      'project rule': path.join(box.project, '.claude', 'rules', 'dup.md'),
      'project rule with paths': path.join(box.project, '.claude', 'rules', 'scoped.md'),
      'sub folder CLAUDE.md': path.join(box.project, 'pkg', 'CLAUDE.md'),
      'parent folder CLAUDE.md': path.join(box.base, 'CLAUDE.md'),
    };
    const names = Object.keys(files);
    for (const [i, name] of names.entries()) {
      const front = name.endsWith('with paths') ? '---\npaths:\n  - "src/**"\n---\n' : '';
      put(files[name], `${front}RULE-${i}-END\n`);
    }
    const { request } = await session(box, port, seen);
    return names.map((name, i) => ({ name, loaded: request.includes(`RULE-${i}-END`) }));
  } finally {
    if (!KEEP) rmSync(box.base, { recursive: true, force: true });
  }
}

/** A plugin's marketplace folder is edited after the install: which text does a session load? */
async function editedPluginCase(port, seen) {
  const box = sandbox();
  try {
    const marketplace = writeMarketplace(box, 'mkt', 'COPY-installed');
    await install(box, port, marketplace, 'user');
    writeMarkdownItems(path.join(marketplace, PLUGIN), 'COPY-edited');
    const loaded = await session(box, port, seen);
    return lines(loaded.listing, `dupskill`).map(markIn);
  } finally {
    if (!KEEP) rmSync(box.base, { recursive: true, force: true });
  }
}

/** A skill and a command of one name inside one plugin. */
async function pluginSkillCommandCase(port, seen) {
  const box = sandbox();
  try {
    const marketplace = writeMarketplace(box, 'mkt', 'COPY-plugin');
    const root = path.join(marketplace, PLUGIN);
    put(path.join(root, 'skills', 'dupname', 'SKILL.md'), markdown('dupname', 'COPY-skill'));
    put(path.join(root, 'commands', 'dupname.md'), markdown('dupname', 'COPY-command'));
    await install(box, port, marketplace, 'user');
    const loaded = await session(box, port, seen);
    const found = lines(loaded.listing, 'dupname');
    return { ...resultOf(found.map(markIn)), saw: found };
  } finally {
    if (!KEEP) rmSync(box.base, { recursive: true, force: true });
  }
}

/** Two plugins of one name from two marketplaces, one installed for the user, one for the project. */
async function twoPluginsCase(port, seen) {
  const box = sandbox();
  try {
    await install(box, port, writeMarketplace(box, 'mkta', 'COPY-user'), 'user');
    await install(box, port, writeMarketplace(box, 'mktb', 'COPY-project'), 'project');
    const loaded = await session(box, port, seen);
    const found = lines(loaded.listing, 'dupskill');
    const { result, winner } = resultOf(found.map(markIn));
    return { result, winner, saw: found };
  } finally {
    if (!KEEP) rmSync(box.base, { recursive: true, force: true });
  }
}

// ── Run ─────────────────────────────────────────────────────────────────────

const realUser = process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude');
const before = fingerprint(realUser);
const seen = [];
const api = await startApi(seen);
const { port } = api.address();

const cases = [];
for (const pair of PAIRS) {
  for (const form of FORMS) {
    if (form === 'cache-link' && pair[1] !== 'plugin') continue;
    cases.push(await pairCase(port, seen, pair, form));
    appendFileSync('/dev/stderr', `${pair.join('+')} ${form}\n`);
  }
}
const skillCommand = [];
for (const [skillIn, commandIn] of [
  ['user', 'user'],
  ['project', 'project'],
  ['project', 'user'],
  ['user', 'project'],
]) {
  skillCommand.push(await skillCommandCase(port, seen, skillIn, commandIn));
}
const twoPlugins = await twoPluginsCase(port, seen);
const pluginSkillCommand = await pluginSkillCommandCase(port, seen);
const rules = await rulesCase(port, seen);
const edited = await editedPluginCase(port, seen);
api.close();

const after = fingerprint(realUser);
const unchanged = before.sha256 === after.sha256;

console.log(`Claude Code ${cases[0].version}\n`);
console.log('| kind | copies | form | result | used | the session loaded |');
console.log('| --- | --- | --- | --- | --- | --- |');
for (const kind of ['skill', 'command', 'agent', 'rule', 'hook', 'mcp']) {
  for (const c of cases) {
    const r = c.results[kind];
    if (!r) continue;
    const saw = r.saw.join('; ').replaceAll(' harmless test item', '').replaceAll('|', '/');
    console.log(`| ${kind} | ${c.pair} | ${c.form} | ${r.result} | ${r.winner ?? ''} | ${saw} |`);
  }
}
for (const c of skillCommand) {
  const saw = c.saw.join('; ').replaceAll(' harmless test item', '');
  console.log(
    `| skill and command | ${c.skillIn} skill, ${c.commandIn} command | copy | ${c.result} | ${c.winner ?? ''} | ${saw} |`,
  );
}
const row = (...cells) => console.log(`| ${cells.join(' | ')} |`);
const short = (found) => found.join('; ').replaceAll(' harmless test item', '');
const { result, winner = '', saw } = pluginSkillCommand;
row('skill and command', 'one plugin', 'copy', result, winner, short(saw));
row(
  'plugin',
  'two marketplaces, one name',
  'copy',
  twoPlugins.result,
  twoPlugins.winner ?? '',
  short(twoPlugins.saw),
);
console.log('\n| rule file | read at the start |');
console.log('| --- | --- |');
for (const r of rules) row(r.name, r.loaded ? 'yes' : 'no');
console.log(
  `\nPlugin of a directory marketplace, edited after the install: loaded ${edited.join(', ')}`,
);
console.log(
  `\nReal user folder, ${before.files} guarded files: ${unchanged ? 'unchanged' : 'CHANGED'}` +
    ` (sha256 ${before.sha256.slice(0, 12)} before, ${after.sha256.slice(0, 12)} after)`,
);
process.exitCode = unchanged ? 0 : 1;
