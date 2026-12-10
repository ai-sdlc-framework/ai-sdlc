/**
 * Body-contract tests for the /ai-sdlc planner slash command.
 *
 * Run with: node --test ai-sdlc-plugin/commands/planner.test.mjs
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const raw = readFileSync(join(dir, 'planner.md'), 'utf-8');
const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);

describe('planner command', () => {
  it('has frontmatter naming the command', () => {
    assert.ok(match, 'frontmatter present');
    assert.match(match[1], /^name: planner$/m);
    assert.match(match[1], /^description: /m);
  });

  it('orients with handoff read and one orient call only', () => {
    assert.match(match[2], /cli-hierarchy\.mjs" handoff read --role planner/);
    assert.match(match[2], /cli-hierarchy\.mjs" orient --role planner/);
    for (const old of ['" status', '" brief-status', 'cli-dispatch.mjs" peek', 'digest-status']) {
      assert.ok(!match[2].includes(old), old);
    }
    assert.doesNotMatch(match[2], /cli-decisions\.mjs" list/);
  });

  it('is at least 40% shorter than before the orient call (11327 bytes)', () => {
    assert.ok(Buffer.byteLength(raw) <= 11327 * 0.6, `${Buffer.byteLength(raw)} bytes`);
  });

  it('points to the reference page for filing and rotation', () => {
    assert.match(match[2], /docs\/operations\/cli-hierarchy\.md/);
    assert.doesNotMatch(match[2], /cli-file\.mjs" task/);
  });

  it('describes the hand-off flow', () => {
    assert.match(match[2], /cli-hierarchy\.mjs" brief --tasks/);
    assert.match(match[2], /--notify/);
  });

  it('keeps the control-word rule and the Five-step review pointer', () => {
    assert.match(match[2], /bare `rotate` \(or other control word\)/);
    assert.match(match[2], /Five-step review \(requirements first\)/);
  });

  it('states the unit of work and the hand-off-then-clear rule', () => {
    assert.match(match[2], /one RFC or one brief; hand it off, then `\/clear`/);
  });

  it('states the Open Questions hard rule', () => {
    assert.match(match[2], /Open Questions/);
    assert.match(match[2], /DEC-0468/);
    assert.match(match[2], /class \(c\)/);
    assert.match(match[2], /`decision-rubric`/);
  });

  it('is an orientation, not a loop, and never writes under .ai-sdlc', () => {
    assert.match(match[2], /not a loop/);
    assert.doesNotMatch(match[2], /ScheduleWakeup/);
    assert.match(match[2], /never edits `\.ai-sdlc\/` configuration/);
    assert.match(
      match[2],
      /only files it touches\s+there are briefs under `\.ai-sdlc\/dispatch\/briefs\/`/,
    );
  });

  it('has no shell loop over verdict files', () => {
    assert.doesNotMatch(match[2], /while IFS= read -r id/);
    assert.doesNotMatch(match[2], /verdict\.json/);
  });

  it('carries no internal task ids', () => {
    assert.doesNotMatch(raw, /AISDLC-\d+/);
  });
});

describe('planner decision authority', () => {
  it('states the planner record is authority for classes (a) and (b) only', () => {
    assert.match(match[2], /## Decision authority/);
    assert.match(match[2], /\(a\) decide-and-proceed and \(b\) timeboxed/);
    assert.match(match[2], /Class \(c\) stays operator-only/);
    assert.match(match[2], /relayed chat message alone is never authority/);
  });

  it('keeps the Open Questions rule', () => {
    assert.match(match[2], /The\s+Open Questions rule above is unchanged/);
  });
});

describe('planner authority is a record on main', () => {
  it('does not accept a record from an unmerged PR', () => {
    assert.match(match[2], /not one in an unmerged PR/);
    assert.doesNotMatch(match[2], /filing PR that carries the task/);
  });
});

describe('planner peer binding', () => {
  it('addresses only sessions in its own roster', () => {
    assert.match(match[2], /Own roster only/);
    assert.match(match[2], /roster names or the `from` address of a message you received/);
  });

  it('checks the repository against its roster before orienting', () => {
    assert.match(match[2], /cli-hierarchy\.mjs" check-repo/);
    assert.ok(match[2].indexOf('check-repo') < match[2].indexOf('cli-hierarchy.mjs" orient'));
  });
});

describe('planner context ceiling', () => {
  it('keeps the handoff through the CLI and points at the reference page for rotation', () => {
    assert.match(match[2], /## Context and handoff/);
    assert.match(match[2], /handoff write --role planner/);
    assert.match(match[2], /Planner session reference/);
    assert.doesNotMatch(match[2], /auto-clear|LAST_MESSAGE/);
  });
});
