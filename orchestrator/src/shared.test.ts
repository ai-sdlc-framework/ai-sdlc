import { describe, it, expect, vi } from 'vitest';
import {
  BRANCH_PATTERN,
  extractIssueNumber,
  extractIssueId,
  issueIdToNumber,
  formatIssueRef,
  getGitHubConfig,
  resolveAutonomyLevel,
  mergeBlockedPaths,
  resolveConstraints,
  isAutonomousStrategy,
  recordMetric,
  validateAndAuditOutput,
  evaluatePipelineCompliance,
  authorizeFilesChanged,
  interpolateBranchPattern,
  interpolatePRTitle,
  buildIssueTemplateVars,
  slugify,
  createPipelineAuthorizationChain,
  createAbacPermissionHook,
  createBlockedPathsHook,
  createAuditLoggingHook,
  validateBranchName,
} from './shared.js';
import type { AutonomyPolicy, AuditLog, MetricStore, AuthorizationHook } from '@ai-sdlc/reference';

// ── Fixtures ─────────────────────────────────────────────────────────

function makePolicy(levels: Array<{ level: number; blockedPaths?: string[] }>): AutonomyPolicy {
  return {
    apiVersion: 'ai-sdlc.io/v1alpha1',
    kind: 'AutonomyPolicy',
    metadata: { name: 'test-policy' },
    spec: {
      levels: levels.map((l) => ({
        level: l.level,
        name: `Level ${l.level}`,
        permissions: { read: ['**'], write: ['src/**', 'tests/**'], execute: ['npm'] },
        guardrails: {
          requireApproval: 'none' as const,
          blockedPaths: l.blockedPaths ?? ['.github/workflows/**'],
        },
        monitoring: 'audit-log' as const,
      })),
      promotionCriteria: {},
      demotionTriggers: [],
    },
  };
}

function makeMockAuditLog(): AuditLog {
  return {
    record: vi.fn().mockImplementation((entry) => ({
      id: 'test-id',
      timestamp: new Date().toISOString(),
      ...entry,
    })),
    entries: vi.fn().mockReturnValue([]),
    query: vi.fn().mockReturnValue([]),
    verifyIntegrity: vi.fn().mockReturnValue({ valid: true }),
  };
}

function makeSilentLogger() {
  return {
    stage: vi.fn(),
    stageEnd: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    summary: vi.fn(),
  };
}

// ── Tests ────────────────────────────────────────────────────────────

describe('BRANCH_PATTERN', () => {
  it('matches ai-sdlc/issue-42', () => {
    expect(BRANCH_PATTERN.test('ai-sdlc/issue-42')).toBe(true);
  });

  it('rejects feature/something', () => {
    expect(BRANCH_PATTERN.test('feature/something')).toBe(false);
  });
});

describe('extractIssueNumber()', () => {
  it('returns the issue number for valid branch', () => {
    expect(extractIssueNumber('ai-sdlc/issue-42')).toBe(42);
  });

  it('returns null for non-matching branch', () => {
    expect(extractIssueNumber('feature/something')).toBeNull();
  });

  it('returns null for partial match', () => {
    expect(extractIssueNumber('ai-sdlc/issue-')).toBeNull();
  });
});

describe('extractIssueId()', () => {
  it('extracts numeric issue ID from branch name', () => {
    expect(extractIssueId('ai-sdlc/issue-42')).toBe('42');
  });

  it('extracts string issue ID from branch name', () => {
    expect(extractIssueId('ai-sdlc/issue-AISDLC-3')).toBe('AISDLC-3');
  });

  it('extracts alphanumeric issue ID', () => {
    expect(extractIssueId('ai-sdlc/issue-PROJECT-123')).toBe('PROJECT-123');
  });

  it('returns null for non-matching branch', () => {
    expect(extractIssueId('feature/something')).toBeNull();
  });

  it('returns null for partial match', () => {
    expect(extractIssueId('ai-sdlc/issue-')).toBeNull();
  });

  it('returns null for branch without issue prefix', () => {
    expect(extractIssueId('ai-sdlc/feature-42')).toBeNull();
  });
});

describe('issueIdToNumber()', () => {
  it('returns number for numeric string', () => {
    expect(issueIdToNumber('42')).toBe(42);
  });

  it('returns number for numeric string with leading zeros', () => {
    expect(issueIdToNumber('007')).toBe(7);
  });

  it('returns null for non-numeric string', () => {
    expect(issueIdToNumber('AISDLC-3')).toBeNull();
  });

  it('returns null for alphanumeric string', () => {
    expect(issueIdToNumber('PROJECT-123')).toBeNull();
  });

  it('returns null for negative number', () => {
    expect(issueIdToNumber('-42')).toBeNull();
  });

  it('returns null for zero', () => {
    expect(issueIdToNumber('0')).toBeNull();
  });

  it('returns null for decimal number', () => {
    expect(issueIdToNumber('42.5')).toBeNull();
  });

  it('returns null for empty string', () => {
    expect(issueIdToNumber('')).toBeNull();
  });
});

describe('formatIssueRef()', () => {
  it('formats numeric ID with # prefix', () => {
    expect(formatIssueRef('42')).toBe('#42');
  });

  it('formats string ID without modification', () => {
    expect(formatIssueRef('AISDLC-3')).toBe('AISDLC-3');
  });

  it('formats alphanumeric ID without modification', () => {
    expect(formatIssueRef('PROJECT-123')).toBe('PROJECT-123');
  });

  it('formats large numeric ID with # prefix', () => {
    expect(formatIssueRef('9999')).toBe('#9999');
  });

  it('formats single digit numeric ID with # prefix', () => {
    expect(formatIssueRef('1')).toBe('#1');
  });

  it('formats non-numeric ID without # prefix', () => {
    expect(formatIssueRef('JIRA-42')).toBe('JIRA-42');
  });
});

describe('getGitHubConfig()', () => {
  it('reads from environment variables', () => {
    const origOwner = process.env.GITHUB_REPOSITORY_OWNER;
    const origRepo = process.env.GITHUB_REPOSITORY;
    const origToken = process.env.GITHUB_TOKEN;

    process.env.GITHUB_REPOSITORY_OWNER = 'test-org';
    process.env.GITHUB_REPOSITORY = 'test-org/test-repo';
    process.env.GITHUB_TOKEN = 'ghp_test123';

    try {
      const config = getGitHubConfig();
      expect(config.org).toBe('test-org');
      expect(config.repo).toBe('test-repo');
      expect(config.token).toBe('ghp_test123');
    } finally {
      process.env.GITHUB_REPOSITORY_OWNER = origOwner;
      process.env.GITHUB_REPOSITORY = origRepo;
      process.env.GITHUB_TOKEN = origToken;
    }
  });

  it('returns defaults when env vars are missing', () => {
    const origOwner = process.env.GITHUB_REPOSITORY_OWNER;
    const origRepo = process.env.GITHUB_REPOSITORY;
    const origToken = process.env.GITHUB_TOKEN;

    delete process.env.GITHUB_REPOSITORY_OWNER;
    delete process.env.GITHUB_REPOSITORY;
    delete process.env.GITHUB_TOKEN;

    try {
      const config = getGitHubConfig();
      expect(config.org).toBe('');
      expect(config.repo).toBe('');
      expect(config.token).toBeUndefined();
    } finally {
      process.env.GITHUB_REPOSITORY_OWNER = origOwner;
      process.env.GITHUB_REPOSITORY = origRepo;
      process.env.GITHUB_TOKEN = origToken;
    }
  });
});

describe('resolveAutonomyLevel()', () => {
  it('finds level 0', () => {
    const policy = makePolicy([{ level: 0 }, { level: 1 }, { level: 2 }]);
    const level = resolveAutonomyLevel(policy, 1);
    expect(level.level).toBe(0);
  });

  it('throws when no matching level exists', () => {
    const policy = makePolicy([{ level: 5 }]);
    expect(() => resolveAutonomyLevel(policy, 1)).toThrow('No autonomy level');
  });
});

describe('mergeBlockedPaths()', () => {
  it('deduplicates blocked paths', () => {
    const merged = mergeBlockedPaths(
      { blockedPaths: ['.github/**', '.ai-sdlc/**'] },
      { blockedPaths: ['.github/**', 'secrets/**'] },
    );
    expect(merged).toEqual(['.github/**', '.ai-sdlc/**', 'secrets/**']);
  });

  it('handles missing arrays', () => {
    const merged = mergeBlockedPaths({}, {});
    expect(merged).toEqual([]);
  });
});

describe('resolveConstraints()', () => {
  it('merges with defaults when no constraints provided', () => {
    const policy = makePolicy([{ level: 1, blockedPaths: ['.github/**'] }]);
    const level = resolveAutonomyLevel(policy);
    const resolved = resolveConstraints(undefined, level);
    // AISDLC-1478: no file-count default.
    expect(resolved.maxFiles).toBeUndefined();
    expect(resolved.requireTests).toBe(true);
    expect(resolved.blockedPaths).toContain('.github/**');
  });

  it('returns no file limit when maxFilesPerChange is omitted (AISDLC-1478)', () => {
    const level = resolveAutonomyLevel(makePolicy([{ level: 1, blockedPaths: [] }]));
    const resolved = resolveConstraints({ requireTests: true, blockedPaths: [] }, level);
    expect(resolved.maxFiles).toBeUndefined();
  });

  it('uses agent constraints when provided', () => {
    const policy = makePolicy([{ level: 1, blockedPaths: ['.github/**'] }]);
    const level = resolveAutonomyLevel(policy);
    const resolved = resolveConstraints(
      { maxFilesPerChange: 5, requireTests: false, blockedPaths: ['.ai-sdlc/**'] },
      level,
    );
    expect(resolved.maxFiles).toBe(5);
    expect(resolved.requireTests).toBe(false);
    expect(resolved.blockedPaths).toContain('.ai-sdlc/**');
    expect(resolved.blockedPaths).toContain('.github/**');
  });
});

describe('isAutonomousStrategy()', () => {
  it('returns true for fully-autonomous', () => {
    expect(isAutonomousStrategy('fully-autonomous')).toBe(true);
  });

  it('returns true for ai-with-review', () => {
    expect(isAutonomousStrategy('ai-with-review')).toBe(true);
  });

  it('returns false for human-led', () => {
    expect(isAutonomousStrategy('human-led')).toBe(false);
  });

  it('returns false for ai-assisted', () => {
    expect(isAutonomousStrategy('ai-assisted')).toBe(false);
  });
});

describe('recordMetric()', () => {
  it('records to store when provided', () => {
    const store = { record: vi.fn() } as unknown as MetricStore;
    recordMetric(store, 'test.metric', 42);
    expect(store.record).toHaveBeenCalledWith({ metric: 'test.metric', value: 42 });
  });

  it('no-ops when store is undefined', () => {
    // Should not throw
    recordMetric(undefined, 'test.metric', 42);
  });
});

describe('validateAndAuditOutput()', () => {
  it('records allowed when validation passes', async () => {
    const auditLog = makeMockAuditLog();
    await validateAndAuditOutput({
      filesChanged: ['src/fix.ts', 'src/fix.test.ts'],
      workDir: '/tmp/test',
      constraints: { maxFilesPerChange: 15, requireTests: true, blockedPaths: [] },
      guardrails: {},
      auditLog,
      log: makeSilentLogger(),
    });
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'check', decision: 'allowed' }),
    );
  });

  it('records the max-files warning without blocking (AISDLC-1478)', async () => {
    const auditLog = makeMockAuditLog();
    const onViolation = vi.fn();
    await validateAndAuditOutput({
      filesChanged: ['src/a.ts', 'src/b.ts', 'src/a.test.ts'],
      workDir: '/tmp/test',
      constraints: { maxFilesPerChange: 2, requireTests: true, blockedPaths: [] },
      guardrails: {},
      auditLog,
      log: makeSilentLogger(),
      onViolation,
    });
    expect(onViolation).not.toHaveBeenCalled();
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'allowed', details: { warnings: ['max-files'] } }),
    );
  });

  it('throws and calls onViolation when validation fails', async () => {
    const auditLog = makeMockAuditLog();
    const onViolation = vi.fn();
    await expect(
      validateAndAuditOutput({
        filesChanged: ['.github/workflows/ci.yml', 'src/fix.test.ts'],
        workDir: '/tmp/test',
        constraints: {
          maxFilesPerChange: 15,
          requireTests: true,
          blockedPaths: ['.github/workflows/**'],
        },
        guardrails: {},
        auditLog,
        log: makeSilentLogger(),
        onViolation,
      }),
    ).rejects.toThrow('guardrail validation');
    expect(onViolation).toHaveBeenCalled();
  });
});

describe('evaluatePipelineCompliance()', () => {
  it('returns compliance reports for all frameworks', () => {
    const reports = evaluatePipelineCompliance(false);
    expect(reports.length).toBeGreaterThan(0);
    for (const report of reports) {
      expect(report).toHaveProperty('framework');
      expect(report).toHaveProperty('coveragePercent');
    }
  });

  it('includes agent-memory control when hasMemory is true', () => {
    const reports = evaluatePipelineCompliance(true);
    // Coverage should be equal or higher with memory
    const reportsWithout = evaluatePipelineCompliance(false);
    const avgWith = reports.reduce((s, r) => s + r.coveragePercent, 0) / reports.length;
    const avgWithout =
      reportsWithout.reduce((s, r) => s + r.coveragePercent, 0) / reportsWithout.length;
    expect(avgWith).toBeGreaterThanOrEqual(avgWithout);
  });
});

describe('interpolateBranchPattern()', () => {
  it('interpolates pattern with variables', () => {
    expect(interpolateBranchPattern('ai-sdlc/issue-{issueNumber}', { issueNumber: '42' })).toBe(
      'ai-sdlc/issue-42',
    );
  });

  it('uses default pattern when none provided', () => {
    expect(interpolateBranchPattern(undefined, { issueNumber: '7' })).toBe('ai-sdlc/issue-7');
  });

  it('leaves unknown placeholders intact', () => {
    expect(interpolateBranchPattern('feat/{unknown}', {})).toBe('feat/{unknown}');
  });
});

describe('interpolatePRTitle()', () => {
  it('interpolates template with variables', () => {
    expect(
      interpolatePRTitle('fix: {issueTitle} (#{issueNumber})', {
        issueTitle: 'Fix bug',
        issueNumber: '42',
      }),
    ).toBe('fix: Fix bug (#42)');
  });

  it('uses default template when none provided', () => {
    expect(interpolatePRTitle(undefined, { issueTitle: 'Add feature', issueNumber: '10' })).toBe(
      'fix: Add feature (#10)',
    );
  });
});

describe('authorizeFilesChanged()', () => {
  it('allows files matching write permissions', () => {
    const auditLog = makeMockAuditLog();
    expect(() =>
      authorizeFilesChanged(
        ['src/foo.ts', 'tests/foo.test.ts'],
        { read: ['**'], write: ['src/**', 'tests/**'], execute: [] },
        undefined,
        auditLog,
        'test-agent',
      ),
    ).not.toThrow();
  });

  it('throws for files outside write permissions', () => {
    const auditLog = makeMockAuditLog();
    expect(() =>
      authorizeFilesChanged(
        ['.github/workflows/ci.yml'],
        { read: ['**'], write: ['src/**'], execute: [] },
        undefined,
        auditLog,
        'test-agent',
      ),
    ).toThrow('Authorization denied');
    expect(auditLog.record).toHaveBeenCalledWith(expect.objectContaining({ decision: 'denied' }));
  });

  it('throws for files matching blocked paths', () => {
    const auditLog = makeMockAuditLog();
    expect(() =>
      authorizeFilesChanged(
        ['src/secret.ts'],
        { read: ['**'], write: ['src/**'], execute: [] },
        { blockedPaths: ['src/secret.ts'] },
        auditLog,
        'test-agent',
      ),
    ).toThrow('Authorization denied');
  });
});

describe('createPipelineAuthorizationChain()', () => {
  it('allows when all hooks pass', () => {
    const allowAll: AuthorizationHook = () => ({ allowed: true });
    const chain = createPipelineAuthorizationChain([allowAll, allowAll]);
    const result = chain({ agent: 'test', action: 'write', target: 'src/foo.ts' });
    expect(result.allowed).toBe(true);
  });

  it('denies on first failing hook (short-circuits)', () => {
    const allow: AuthorizationHook = () => ({ allowed: true });
    const deny: AuthorizationHook = () => ({
      allowed: false,
      reason: 'denied by hook',
      layer: 'permissions',
    });
    const shouldNotRun = vi.fn(() => ({ allowed: true })) as AuthorizationHook;

    const chain = createPipelineAuthorizationChain([allow, deny, shouldNotRun]);
    const result = chain({ agent: 'test', action: 'write', target: 'src/foo.ts' });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('denied by hook');
    expect(shouldNotRun).not.toHaveBeenCalled();
  });

  it('preserves hook execution order', () => {
    const order: number[] = [];
    const hook1: AuthorizationHook = () => {
      order.push(1);
      return { allowed: true };
    };
    const hook2: AuthorizationHook = () => {
      order.push(2);
      return { allowed: true };
    };
    const hook3: AuthorizationHook = () => {
      order.push(3);
      return { allowed: true };
    };

    const chain = createPipelineAuthorizationChain([hook1, hook2, hook3]);
    chain({ agent: 'test', action: 'write', target: 'src/foo.ts' });
    expect(order).toEqual([1, 2, 3]);
  });

  it('works with empty hook list', () => {
    const chain = createPipelineAuthorizationChain([]);
    const result = chain({ agent: 'test', action: 'write', target: 'src/foo.ts' });
    expect(result.allowed).toBe(true);
  });
});

describe('createAbacPermissionHook()', () => {
  it('allows when permissions match', () => {
    const hook = createAbacPermissionHook(
      { read: ['**'], write: ['src/**'], execute: [] },
      undefined,
    );
    const result = hook({ agent: 'test', action: 'write', target: 'src/foo.ts' });
    expect(result.allowed).toBe(true);
  });

  it('denies when permissions do not match', () => {
    const hook = createAbacPermissionHook(
      { read: ['**'], write: ['src/**'], execute: [] },
      undefined,
    );
    const result = hook({ agent: 'test', action: 'write', target: '.github/ci.yml' });
    expect(result.allowed).toBe(false);
  });
});

describe('createBlockedPathsHook()', () => {
  it('allows non-blocked paths', () => {
    const hook = createBlockedPathsHook(['.github/**']);
    const result = hook({ agent: 'test', action: 'write', target: 'src/foo.ts' });
    expect(result.allowed).toBe(true);
  });

  it('denies blocked paths', () => {
    const hook = createBlockedPathsHook(['.github/**', '.ai-sdlc/**']);
    const result = hook({ agent: 'test', action: 'write', target: '.github/workflows/ci.yml' });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('.github');
  });
});

describe('createAuditLoggingHook()', () => {
  it('records audit entry and always allows', () => {
    const auditLog = makeMockAuditLog();
    const hook = createAuditLoggingHook(auditLog);
    const result = hook({ agent: 'test-agent', action: 'write', target: 'src/foo.ts' });
    expect(result.allowed).toBe(true);
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: 'test-agent',
        action: 'write',
        resource: 'src/foo.ts',
        decision: 'allowed',
      }),
    );
  });
});

describe('authorization chain composition', () => {
  it('composes ABAC + blocked-paths + audit into a working chain', () => {
    const auditLog = makeMockAuditLog();
    const chain = createPipelineAuthorizationChain([
      createAbacPermissionHook({ read: ['**'], write: ['src/**'], execute: [] }, undefined),
      createBlockedPathsHook(['.github/**']),
      createAuditLoggingHook(auditLog),
    ]);

    // Allowed path
    const allowed = chain({ agent: 'coder', action: 'write', target: 'src/index.ts' });
    expect(allowed.allowed).toBe(true);

    // Blocked by ABAC (no write permission)
    const deniedAbac = chain({ agent: 'coder', action: 'write', target: '.env' });
    expect(deniedAbac.allowed).toBe(false);
  });
});

describe('slugify()', () => {
  it('lowercases and dasherizes alphanumerics', () => {
    expect(slugify('Hello World')).toBe('hello-world');
  });

  it('collapses multiple non-alphanumerics to a single dash', () => {
    expect(slugify('foo  ::  bar___baz')).toBe('foo-bar-baz');
  });

  it('strips leading and trailing dashes', () => {
    expect(slugify('---hello---')).toBe('hello');
  });

  it('truncates long inputs at a word boundary', () => {
    const slug = slugify('Documentation consolidation: ai-sdlc/docs ↔ ai-sdlc-io/content', 40);
    expect(slug.length).toBeLessThanOrEqual(40);
    // Should not end mid-word; should end on a word boundary (no trailing partial word).
    expect(slug).not.toMatch(/-[a-z]{1,2}$/);
  });

  it('falls back to hard truncation when there is no late dash', () => {
    // Very long single token
    const slug = slugify('a'.repeat(80), 40);
    expect(slug.length).toBe(40);
  });

  it('returns empty string for input with no alphanumerics', () => {
    expect(slugify('  !!!  ')).toBe('');
  });
});

describe('buildIssueTemplateVars()', () => {
  it('exposes both legacy {issueNumber} and new {issueId} for backward compat', () => {
    const vars = buildIssueTemplateVars('AISDLC-68', 'Documentation consolidation');
    expect(vars.issueNumber).toBe('AISDLC-68');
    expect(vars.issueId).toBe('AISDLC-68');
    expect(vars.issueIdLower).toBe('aisdlc-68');
    expect(vars.issueTitle).toBe('Documentation consolidation');
    expect(vars.slug).toBe('documentation-consolidation');
  });

  it('handles numeric (GitHub) issue IDs cleanly', () => {
    const vars = buildIssueTemplateVars('42', 'Fix the alignment bug');
    expect(vars.issueId).toBe('42');
    expect(vars.issueIdLower).toBe('42');
    expect(vars.slug).toBe('fix-the-alignment-bug');
  });

  it('produces backlog-friendly branch via interpolateBranchPattern', () => {
    const vars = buildIssueTemplateVars('AISDLC-68', 'Documentation consolidation');
    const branch = interpolateBranchPattern('ai-sdlc/{issueIdLower}-{slug}', vars);
    expect(branch).toBe('ai-sdlc/aisdlc-68-documentation-consolidation');
  });

  it('produces backlog-friendly PR title via interpolatePRTitle', () => {
    const vars = buildIssueTemplateVars('AISDLC-68', 'Docs consolidation');
    const title = interpolatePRTitle('feat: {issueTitle} ({issueId})', vars);
    expect(title).toBe('feat: Docs consolidation (AISDLC-68)');
  });
});

// ── validateBranchName (CodeQL alert #167 regression tests) ──────────

describe('validateBranchName()', () => {
  it('accepts valid branch names', () => {
    expect(() => validateBranchName('ai-sdlc/issue-42')).not.toThrow();
    expect(() => validateBranchName('fix/codeql-findings')).not.toThrow();
    expect(() => validateBranchName('feat/some_feature.v2')).not.toThrow();
    expect(() => validateBranchName('AISDLC-535')).not.toThrow();
  });

  it('rejects a branch name starting with a hyphen (git-flag injection)', () => {
    expect(() => validateBranchName('-upload-pack=evil')).toThrow(/starts with '-'/);
    expect(() => validateBranchName('--upload-pack=evil')).toThrow(/starts with '-'/);
  });

  it('rejects branch names with shell-special characters', () => {
    expect(() => validateBranchName('foo;rm -rf /')).toThrow(/safe ref charset/);
    expect(() => validateBranchName('foo$(evil)')).toThrow(/safe ref charset/);
    expect(() => validateBranchName('foo bar')).toThrow(/safe ref charset/);
  });

  it('rejects branch names with characters outside [A-Za-z0-9/_.-]', () => {
    expect(() => validateBranchName('foo:bar')).toThrow(/safe ref charset/);
    expect(() => validateBranchName('foo@bar')).toThrow(/safe ref charset/);
    expect(() => validateBranchName('foo\x00bar')).toThrow(/safe ref charset/);
  });

  it('rejects empty string (no valid ref characters)', () => {
    // An empty branch name would be passed as an empty argument to git,
    // which is a malformed invocation. The regex ^[A-Za-z0-9/_.-]+$ requires
    // at least one character, so empty string correctly fails.
    expect(() => validateBranchName('')).toThrow(/safe ref charset/);
  });
});
