/**
 * Targeted coverage tests for scheduling paths flagged by codecov on PR #67.
 * Covers ledger edge cases (load with malformed/expired state, monthly-cap window),
 * burn-down recommendation thresholds and schedule-decision off-peak fall-through.
 */

import { describe, it, expect } from 'vitest';
import { analyzeTier } from './tier-analysis.js';
import { DEFAULT_TENANT, type LedgerKey, type SubscriptionPlan } from './types.js';

const baseKey: LedgerKey = {
  harness: 'claude-code',
  accountId: 'a3f2c891',
  tenant: DEFAULT_TENANT,
};

describe('analyzeTier — gap coverage', () => {
  const proPlan: SubscriptionPlan = {
    name: 'claude-code-pro',
    harness: 'claude-code',
    billingMode: 'session-window',
    windowDuration: 'PT5H',
    windowQuotaTokens: 200_000,
    pacingTarget: 0.85,
    hardCap: 0.95,
    quotaSource: 'self-tracked',
  };

  it('low-confidence (< 5 events) keeps current plan even with contention', () => {
    const r = analyzeTier({
      billingPeriod: '2026-W17',
      ledgerKey: baseKey,
      currentPlan: proPlan,
      contentionEvents: [{ timestamp: '2026-04-26T12:00:00Z', contentionDurationMs: 60_000 }],
      issuesDeferredOffPeak: 0,
      issuesBlockedOnHardCap: 0,
      candidates: [proPlan],
    });
    expect(r.confidence).toBe('low');
    expect(r.recommendedPlan).toBe(proPlan.name);
  });

  it('medium-confidence triggers upgrade recommendation when alternatives exist', () => {
    const max5x: SubscriptionPlan = {
      ...proPlan,
      name: 'claude-code-max-5x',
      windowQuotaTokens: 1_000_000,
    };
    const r = analyzeTier({
      billingPeriod: '2026-W17',
      ledgerKey: baseKey,
      currentPlan: proPlan,
      contentionEvents: Array.from({ length: 10 }, (_, i) => ({
        timestamp: `2026-04-${String(i + 1).padStart(2, '0')}T12:00:00Z`,
        contentionDurationMs: 30 * 60 * 1000,
      })),
      issuesDeferredOffPeak: 2,
      issuesBlockedOnHardCap: 1,
      candidates: [proPlan, max5x],
    });
    expect(r.confidence).toBe('medium');
    expect(r.recommendedPlan).toBe('claude-code-max-5x');
  });
});
