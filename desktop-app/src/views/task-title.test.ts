import { describe, expect, it } from 'vitest';
import {
  SCOPE_PALETTE_SIZE,
  displaySubject,
  parseTitle,
  scopeIndex,
  shortScope,
} from './task-title.js';

describe('parseTitle (AISDLC-1617)', () => {
  it('splits type only, type and scope, and a breaking marker', () => {
    expect(parseTitle('chore: tidy')).toEqual({ type: 'chore', breaking: false, subject: 'tidy' });
    expect(parseTitle('fix(hooks): refuse a kill')).toEqual({
      type: 'fix',
      scope: 'hooks',
      breaking: false,
      subject: 'refuse a kill',
    });
    expect(parseTitle('feat(api)!: drop v1')).toMatchObject({
      type: 'feat',
      scope: 'api',
      breaking: true,
      subject: 'drop v1',
    });
    expect(parseTitle('feat!: drop')).toMatchObject({ type: 'feat', breaking: true });
  });

  it('shows a title without a prefix whole, and keeps a colon inside the subject', () => {
    expect(parseTitle('Hierarchy loop canary probe')).toEqual({
      breaking: false,
      subject: 'Hierarchy loop canary probe',
    });
    expect(parseTitle('Note: this is not a prefix')).toEqual({
      breaking: false,
      subject: 'Note: this is not a prefix',
    });
    expect(parseTitle('fix(x): a: b: c')).toMatchObject({ type: 'fix', subject: 'a: b: c' });
  });

  it('capitalizes the first letter for display only', () => {
    expect(displaySubject('refuse a kill')).toBe('Refuse a kill');
    expect(displaySubject('')).toBe('');
  });

  it('gives a scope a stable palette index and cuts a long scope at 16 characters', () => {
    expect(scopeIndex('hooks')).toBe(scopeIndex('hooks'));
    for (const s of ['hooks', 'desktop-app', 'pipeline-cli', 'x', '']) {
      expect(scopeIndex(s)).toBeGreaterThanOrEqual(0);
      expect(scopeIndex(s)).toBeLessThan(SCOPE_PALETTE_SIZE);
    }
    expect(scopeIndex('hooks')).toBe(3);
    expect(shortScope('sixteen-chars-ok')).toBe('sixteen-chars-ok');
    expect(shortScope('seventeen-chars-xx')).toBe('seventeen-chars…');
    expect([...shortScope('seventeen-chars-xx')]).toHaveLength(16);
  });
});
