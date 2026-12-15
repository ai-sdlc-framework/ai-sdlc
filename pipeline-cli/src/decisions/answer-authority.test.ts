import { describe, expect, it } from 'vitest';
import {
  answerAuthority,
  scribeSuffix,
  answerReplacementRefusal,
  claimedAuthorityRefusal,
  supersedeRefusal,
  verifiedAuthority,
} from './answer-authority.js';
import type { Decision } from './decision-record.js';

const decision = (
  id: string,
  lifecycle: string,
  answeredBy?: string,
  source = 'ad-hoc',
): Decision =>
  ({
    metadata: { id, source },
    status: { lifecycle, answeredBy: answeredBy ?? null, answeredOptionId: 'a' },
  }) as unknown as Decision;

const never = () => false;

describe('answerAuthority (AISDLC-1576)', () => {
  it.each([
    ['operator', 2],
    ['operator:dom', 2],
    ['operator (dom) via planner rubric', 2],
    ['dominique@reliablegenius.io', 2],
    ['planner', 1],
    ['ai-sdlc-planner', 1],
    ['operator-dispatch', 0],
    ['framework', 0],
    ['dominique', 0],
    ['', 0],
    [null, 0],
  ])('%s -> %s', (by, rank) => {
    expect(answerAuthority(by)).toBe(rank);
  });
});

describe('answerReplacementRefusal (AISDLC-1576)', () => {
  const cur = { optionId: 'a', by: 'planner' };
  it('accepts another option, and a higher authority with the same option', () => {
    expect(answerReplacementRefusal('DEC-1', cur, { optionId: 'b', by: 'planner' })).toBeNull();
    expect(answerReplacementRefusal('DEC-1', cur, { optionId: 'a', by: 'operator' })).toBeNull();
  });
  it('refuses a double write', () => {
    expect(answerReplacementRefusal('DEC-1', cur, { optionId: 'a', by: 'planner' })).toMatch(
      /^duplicate \(decisionId, type\) pair DEC-1 operator-answered/,
    );
    expect(
      answerReplacementRefusal(
        'DEC-1',
        { optionId: 'a', by: null },
        { optionId: 'a', by: undefined },
      ),
    ).toMatch(/by unknown/);
  });
  it('refuses less authority and names the rule', () => {
    expect(
      answerReplacementRefusal(
        'DEC-1',
        { optionId: 'a', by: 'operator' },
        { optionId: 'b', by: 'planner' },
      ),
    ).toMatch(/operator above planner above every other role/);
    expect(answerReplacementRefusal('DEC-1', cur, { optionId: 'b', by: undefined })).toMatch(
      /unknown \(other role\)/,
    );
  });
});

describe('supersedeRefusal (AISDLC-1576)', () => {
  it.each(['archived', 'superseded', 'withdrawn'])('refuses a %s target', (lc) => {
    expect(
      supersedeRefusal(decision('DEC-1', lc), decision('DEC-2', 'answered', 'operator'), never),
    ).toMatch(new RegExp(`already ${lc}`));
  });
  it('allows an open target', () => {
    expect(supersedeRefusal(decision('DEC-1', 'open'), null, never)).toBeNull();
  });
  it('allows the bare fallback shape and an imported historical answer without a record', () => {
    expect(supersedeRefusal(decision('DEC-1', 'answered'), null, () => true)).toBeNull();
    expect(
      supersedeRefusal(decision('DEC-1', 'answered', 'x', 'historical-import'), null, never),
    ).toBeNull();
  });
  it('refuses an answered target when the superseding record is missing or open', () => {
    const t = decision('DEC-1', 'answered', 'planner');
    expect(supersedeRefusal(t, null, never)).toMatch(/must be answered first/);
    expect(supersedeRefusal(t, decision('DEC-2', 'open'), never)).toMatch(/DEC-2 must be answered/);
  });
  it('compares the answerers', () => {
    const t = decision('DEC-1', 'answered', 'planner');
    expect(supersedeRefusal(t, decision('DEC-2', 'answered', 'operator'), never)).toBeNull();
    expect(supersedeRefusal(t, decision('DEC-2', 'answered', 'planner'), never)).toBeNull();
    expect(
      supersedeRefusal(
        decision('DEC-1', 'answered', 'operator'),
        decision('DEC-2', 'answered'),
        never,
      ),
    ).toMatch(/less authority/);
  });
});

describe('verified caller authority (DEC-0039)', () => {
  it('maps the caller to a rank', () => {
    expect(verifiedAuthority({ caller: null })).toBe(2);
    expect(verifiedAuthority({ caller: { name: 'p', role: 'planner' } })).toBe(1);
    expect(verifiedAuthority({ caller: { name: 'd', role: 'operator-dispatch' } })).toBe(0);
    expect(verifiedAuthority({ caller: null, error: 'boom' })).toBe(0);
  });
  it('refuses a claimed by that outranks the caller', () => {
    expect(claimedAuthorityRefusal('operator', 1)).toMatch(/claims operator authority/);
    expect(claimedAuthorityRefusal('me@x.com', 0)).toMatch(/verified as other role/);
    expect(claimedAuthorityRefusal('operator', 2)).toBeNull();
    expect(claimedAuthorityRefusal('planner', 1)).toBeNull();
    expect(claimedAuthorityRefusal(undefined, 0)).toBeNull();
  });
  it('ranks a planner name containing an address as planner', () => {
    expect(answerAuthority('planner@x.com')).toBe(1);
  });
});

describe('scribeSuffix (AISDLC-1612)', () => {
  it('names the scribe only when it differs from the principal', () => {
    expect(scribeSuffix('operator', 'planner-1')).toBe(', recorded by planner-1');
    expect(scribeSuffix('planner-1', 'planner-1')).toBe('');
    expect(scribeSuffix('operator', undefined)).toBe('');
    expect(scribeSuffix('operator', null)).toBe('');
  });
});
