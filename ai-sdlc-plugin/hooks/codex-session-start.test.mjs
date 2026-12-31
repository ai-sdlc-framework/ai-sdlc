/**
 * AISDLC-1921: the Codex session-start marker. Run:
 *   node --test ai-sdlc-plugin/hooks/codex-session-start.test.mjs
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'codex-session-start.sh');
const root = mkdtempSync(join(tmpdir(), 'codex-session-'));
after(() => rmSync(root, { recursive: true, force: true }));

const ID = '01a2ca2c-e01f-7730-9e43-28e38815aa17';

function start(home, input) {
  const env = { PATH: process.env.PATH, HOME: root, CODEX_HOME: home };
  const res = spawnSync('bash', [HOOK], {
    env,
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf-8',
  });
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '');
}

const markers = (home) => join(home, 'ai-sdlc-codex-review', 'markers');
const marker = (home) => readFileSync(join(markers(home), `${ID}.json`), 'utf-8');

describe('codex session-start marker', () => {
  it('writes a marker with the session id for a new session', () => {
    const home = join(root, 'new');
    start(home, { session_id: ID, source: 'startup' });
    const written = JSON.parse(marker(home));
    assert.equal(written.sessionId, ID);
    assert.equal(written.source, 'startup');
    assert.ok(Number.isFinite(Date.parse(written.firedAt)));
  });

  it('writes none for a resumed session', () => {
    const home = join(root, 'resumed');
    start(home, { session_id: ID, source: 'resume' });
    assert.equal(existsSync(markers(home)), false);
  });

  it('never writes a marker again', () => {
    const home = join(root, 'again');
    start(home, { session_id: ID, source: 'startup' });
    const first = marker(home);
    for (const source of ['resume', 'startup']) start(home, { session_id: ID, source });
    assert.equal(marker(home), first);
  });

  it('writes nothing for an id that is a path, or for input that is not JSON', () => {
    const home = join(root, 'bad');
    start(home, { session_id: '../../escape', source: 'startup' });
    start(home, 'not json');
    assert.equal(existsSync(markers(home)) ? readdirSync(markers(home)).length : 0, 0);
  });
});
