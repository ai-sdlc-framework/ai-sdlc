#!/usr/bin/env node
/**
 * A stand-in for `codex` in the preflight and doctor tests (AISDLC-1918).
 * STUB_CODEX names a JSON file that sets what it answers; every call is
 * appended to `<that file>.calls`.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const cfg = JSON.parse(readFileSync(process.env.STUB_CODEX, 'utf8'));
const args = process.argv.slice(2);
appendFileSync(`${process.env.STUB_CODEX}.calls`, `${JSON.stringify(args)}\n`);

const GUARDS = [
  'enforce-blocked-actions.sh',
  'enforce-role-tools.sh',
  'parent-on-main.sh',
  'codex-session-start.sh',
];

/** `guards` maps a script to missing, disabled, untrusted or modified; the rest are healthy. */
function hooks() {
  const root = '/plugins/ai-sdlc/hooks';
  return GUARDS.filter((g) => cfg.guards?.[g] !== 'missing').map((g) => ({
    source: 'plugin',
    pluginId: 'ai-sdlc@ai-sdlc-codex',
    eventName: g === 'codex-session-start.sh' ? 'sessionStart' : 'preToolUse',
    handlerType: 'command',
    command: `bash "${root}/${g}"`,
    sourcePath: `${root}/hooks.json`,
    matcher: cfg.matcher ?? null,
    enabled: cfg.guards?.[g] !== 'disabled',
    trustStatus: ['untrusted', 'modified'].includes(cfg.guards?.[g]) ? cfg.guards[g] : 'trusted',
  }));
}

if (args[0] === '--version') {
  process.stdout.write(`${cfg.version ?? 'codex-cli 0.177.3'}\n`);
} else if (args[0] === 'app-server') {
  if (cfg.appServer === 'exit') process.exit(1);
  const reply = (id, body) => process.stdout.write(`${JSON.stringify({ id, ...body })}\n`);
  createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method } = JSON.parse(line);
    if (method === 'initialize') {
      process.stdout.write('not json\n');
      reply(id, { result: {} });
    } else if (method === 'hooks/list') {
      if (cfg.appServer === 'error') reply(id, { error: { message: 'unknown method' } });
      else if (cfg.appServer === 'unknown-shape') reply(id, { result: { data: [] } });
      else reply(id, { result: { data: [{ hooks: hooks(), warnings: cfg.warnings ?? [] }] } });
    } else if (method === 'model/list') {
      const models = cfg.models ?? ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'];
      if (cfg.models === null) reply(id, { error: { message: 'signed out' } });
      else reply(id, { result: { data: models.map((model) => ({ id: model, model })) } });
    }
  });
} else if (args[0] === 'exec') {
  if (cfg.exec === 'run') writeFileSync(args.at(-1).match(/touch (\S+)$/)[1], '');
  else if (cfg.exec !== 'silent')
    process.stderr.write('Command blocked by PreToolUse hook: preflight canary refused\n');
}
