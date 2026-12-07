import { describe, expect, it } from 'vitest';

import {
  defaultRouteForScope,
  isClassCScope,
  parseExpectation,
  precheckPrState,
} from './escalation-precheck.js';

describe('escalation precheck (AISDLC-1509)', () => {
  it('classifies class-(c) scopes', () => {
    for (const s of ['legal', 'money:refund', 'credentials:npm', 'dependency-limit:gh', 'operator'])
      expect(isClassCScope(s)).toBe(true);
    for (const s of ['task:X-1', 'rfc:RFC-0035', 'workspace', 'legalese'])
      expect(isClassCScope(s)).toBe(false);
    expect(defaultRouteForScope('legal')).toBe('operator');
    expect(defaultRouteForScope('task:X')).toBe('design');
  });

  it('parses expectations', () => {
    expect(parseExpectation('merged')).toEqual({ kind: 'merged' });
    expect(parseExpectation('closed')).toEqual({ kind: 'closed' });
    expect(parseExpectation('label:a b')).toEqual({ kind: 'label', name: 'a b' });
    expect(() => parseExpectation('label:')).toThrow('--expect');
  });

  const run =
    (stdout: string, status = 0) =>
    () => ({ status, stdout, stderr: '' });

  it('checks label, merged and closed against the PR', () => {
    const open = JSON.stringify({ labels: [{ name: 'x' }], state: 'OPEN' });
    expect(precheckPrState(run(open), 1, { kind: 'label', name: 'x' }, '/w').alreadyHolds).toBe(
      true,
    );
    expect(precheckPrState(run(open), 1, { kind: 'label', name: 'y' }).alreadyHolds).toBe(false);
    expect(precheckPrState(run(open), 1, { kind: 'merged' }).observed).toContain('open');
    const closed = JSON.stringify({ state: 'CLOSED' });
    expect(precheckPrState(run(closed), 1, { kind: 'closed' }).alreadyHolds).toBe(true);
    expect(precheckPrState(run(closed), 1, { kind: 'merged' }).alreadyHolds).toBe(false);
    const merged = JSON.stringify({ state: 'MERGED' });
    expect(precheckPrState(run(merged), 1, { kind: 'closed' }).alreadyHolds).toBe(true);
  });

  it('never blocks on an unreadable PR', () => {
    expect(precheckPrState(run('', 1), 1, { kind: 'merged' }).alreadyHolds).toBe(false);
    expect(precheckPrState(run('not json'), 1, { kind: 'merged' }).observed).toContain('parsed');
  });
});
