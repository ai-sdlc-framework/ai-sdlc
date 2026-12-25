/**
 * Ratchet (RFC-0058 phase 4, AISDLC-1037): `tmux send-keys` is confined to the remaining
 * interim call sites. The list only shrinks; a new site fails this test.
 *   - tmux.ts `sendExit` and `confirmExitDialog` (down/restart ask a session to exit)
 *   - brief-notify.ts (`brief --notify` types a line into the dispatch pane)
 * AISDLC-1465: rotation types nothing. The dispatch-owned typed `/clear` (clear.ts, tmux.ts
 * `sendLine`) is deleted; a session's hooks module rotates itself.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const ALLOWED = new Set(['tmux.ts', 'brief-notify.ts']);
const sources = () => readdirSync(here).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));

describe('send-keys ratchet', () => {
  it('only the allowlisted hierarchy sources invoke send-keys', () => {
    const offenders = sources()
      .filter((f) => readFileSync(join(here, f), 'utf8').includes("'send-keys'"))
      .filter((f) => !ALLOWED.has(f));
    expect(offenders).toEqual([]);
  });

  it('no decision notice goes through the pane sender (AISDLC-1753)', () => {
    const chain = readFileSync(join(here, '..', 'decisions', 'escalation-chain.ts'), 'utf8');
    expect(chain).not.toMatch(/brief-notify|createTmuxBriefSender|send-keys/);
  });

  it('tmux.ts sends keys only for the exit request and the exit dialog', () => {
    const src = readFileSync(join(here, 'tmux.ts'), 'utf8');
    expect(src.match(/'send-keys'/g)).toHaveLength(2);
    expect(src).not.toMatch(/export function sendLine/);
  });

  it('no rotation path types /clear: clear.ts is gone and no source sends it as keys (AISDLC-1465)', () => {
    expect(existsSync(join(here, 'clear.ts'))).toBe(false);
    const typed = sources().filter((f) =>
      /send-keys[^\n]*\/clear|sendLine\([^)]*'\/clear'/.test(readFileSync(join(here, f), 'utf8')),
    );
    expect(typed).toEqual([]);
  });
});
