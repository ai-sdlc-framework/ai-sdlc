/**
 * AISDLC-1798: the planner's Stop hook sends back once a reply that recommends an
 * action or asks for a go and records it nowhere.
 *
 * Run with: node --test ai-sdlc-plugin/hooks/recommendation-gate.test.mjs
 */

import { describe, it, afterEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HOOK_DIR = dirname(fileURLToPath(import.meta.url));
const { recommendationGate } = require('./recommendation-gate');
const lib = require('./lib/recommendation-gate');

const TURN_AT = '2026-12-29T10:00:00.000Z';
const ASK = 'Two files are stale. Shall I go ahead and delete them?';
const roots = [];

afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function write(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** A repository with a roster and a transcript of one turn ending in `reply`. */
function setup(reply, { ledger } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'rec-gate-'));
  roots.push(root);
  write(join(root, '.ai-sdlc', 'dispatch', 'hierarchy.json'), JSON.stringify({ sessions: [] }));
  write(join(root, 'backlog', 'config.yml'), "task_prefix: 'ACME'\n");
  const transcript = join(root, 'transcript.jsonl');
  const entries = [
    { type: 'user', timestamp: TURN_AT, message: { content: 'status?' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: reply }] } },
  ];
  write(transcript, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  if (ledger) {
    write(
      join(root, '.claude', 'memory', 'handoff_ledger_planner.jsonl'),
      ledger.map((at) => JSON.stringify({ at, kind: 'asked', url: '' })).join('\n') + '\n',
    );
  }
  const input = { session_id: 's1', transcript_path: transcript, cwd: root };
  return { root, input };
}

const planner = () => ({ role: 'planner', name: 'planner' });
const run = (input, sessionOf = planner) => recommendationGate(input, { env: {}, sessionOf });

describe('recommendation gate', () => {
  it('sends back a planner reply that asks for a go and records it nowhere', () => {
    const { root, input } = setup(ASK);
    const result = run(input);
    assert.equal(result.decision, 'block');
    assert.match(result.reason, /Shall I go ahead/);
    assert.match(result.reason, /class \(a\)/);
    assert.match(result.reason, /class \(b\)/);
    assert.match(result.reason, /--operator-only/);
    const logDir = join(root, '.ai-sdlc', 'artifacts', '_recommendation-gate');
    const line = JSON.parse(readFileSync(join(logDir, readdirSync(logDir)[0]), 'utf-8'));
    assert.equal(line.sessionId, 's1');
    assert.equal(line.excerpts.length, 1);
  });

  it('prefers last_assistant_message over the transcript', () => {
    const { input } = setup('All done.');
    assert.equal(run({ ...input, last_assistant_message: ASK }).decision, 'block');
    assert.equal(run({ ...setup(ASK).input, last_assistant_message: 'All done.' }), null);
  });

  it('passes a reply whose recommendations all carry an id', () => {
    for (const reply of [
      'Shall I go ahead with ACME-12?',
      'I recommend option a of DEC-0007.',
      'Do you want me to hold #4432?',
      'I suggest we land PR 12 first.',
      'May I close https://github.com/o/r/pull/9 now?',
      'I recommend these:\n\n- file it as ACME-1\n- decide it in DEC-2',
      'What I recommend:\n\n| ACME-1 | file it |\n| DEC-2 | decide it |',
    ]) {
      assert.equal(run(setup(reply).input), null, reply);
    }
  });

  it('flags a list introduction when one item has no id, and a token that is not an id', () => {
    assert.ok(run(setup('I recommend these:\n\n- ACME-1\n- tidy the folder').input));
    assert.ok(run(setup('I recommend we switch to UTF-8.').input));
  });

  it('passes a reply without a recommendation, and ignores code and quotes', () => {
    for (const reply of [
      'The build passed. Nothing needs you.',
      '```\nShall I go ahead?\n```',
      '> Shall I go ahead?\n\nThat was the old question.',
      'Tasks filed on your go. Your approval is noted.',
    ]) {
      assert.equal(run(setup(reply).input), null, reply);
    }
  });

  it('passes after a ledger entry of the same turn, not after an older one', () => {
    assert.equal(run(setup(ASK, { ledger: ['2026-12-29T10:00:05.000Z'] }).input), null);
    assert.ok(run(setup(ASK, { ledger: ['2026-12-28T10:00:00.000Z'] }).input));
  });

  it('passes a session with another role or no role', () => {
    const { input } = setup(ASK);
    assert.equal(
      run(input, () => ({ role: 'executor', name: 'e1' })),
      null,
    );
    assert.equal(
      run(input, () => null),
      null,
    );
    assert.equal(recommendationGate(input, { env: {} }), null);
    const noRoster = setup(ASK);
    rmSync(join(noRoster.root, '.ai-sdlc'), { recursive: true });
    assert.equal(run(noRoster.input), null);
  });

  it('passes a second Stop of the same turn', () => {
    const { input } = setup(ASK);
    assert.equal(run({ ...input, stop_hook_active: true }), null);
  });

  it('passes on an error of its own', () => {
    const { input } = setup(ASK);
    assert.equal(
      run(input, () => {
        throw new Error('boom');
      }),
      null,
    );
    assert.equal(run(null), null);
    // the ledger path is a directory: reading it fails
    const broken = setup(ASK);
    mkdirSync(join(broken.root, '.claude', 'memory', 'handoff_ledger_planner.jsonl'), {
      recursive: true,
    });
    assert.equal(run(broken.input), null);
    // no readable turn: an entry of this turn cannot be told apart
    assert.equal(run({ ...input, transcript_path: '/nope', last_assistant_message: ASK }), null);
  });

  it('exits 0 and prints nothing on unreadable hook input', () => {
    const res = spawnSync(process.execPath, [join(HOOK_DIR, 'recommendation-gate.js')], {
      input: 'not json',
      encoding: 'utf-8',
    });
    assert.equal(res.status, 0);
    assert.equal(res.stdout, '');
  });

  it('is registered as a plugin Stop hook', () => {
    const plugin = JSON.parse(
      readFileSync(resolve(HOOK_DIR, '..', '.claude-plugin', 'plugin.json'), 'utf-8'),
    );
    const commands = plugin.hooks.Stop.flatMap((g) => g.hooks.map((h) => h.command));
    assert.ok(commands.some((c) => c.includes('recommendation-gate.sh')));
    assert.ok(existsSync(join(HOOK_DIR, 'recommendation-gate.sh')));
  });

  it('defaults the task prefix and reads it from the backlog config', () => {
    assert.equal(lib.readTaskPrefix('/nope'), undefined);
    assert.deepEqual(lib.unrecordedRecommendations('Shall I file AISDLC-3?'), []);
  });

  it('counts an id as a reference only with a known prefix', () => {
    for (const ref of ['aisdlc-3.1', 'DEC-4', 'GH-5', 'JIRA-PROJ-6', 'LINEAR-ENG-7', '#8']) {
      assert.equal(lib.namesReference(`see ${ref}`), true, ref);
    }
    assert.equal(lib.namesReference('the file is UTF-8 and SHA-256'), false);
  });
});
