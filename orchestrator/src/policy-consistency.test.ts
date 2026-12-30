import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateCommand } from './cli/commands/validate.js';
import { checkPolicyConsistency, globCovers } from './policy-consistency.js';

const policy = (write: string[], blockedPaths: string[]) => ({
  apiVersion: 'ai-sdlc.io/v1alpha1',
  kind: 'AutonomyPolicy',
  metadata: { name: 'p' },
  spec: {
    levels: [
      {
        level: 1,
        name: 'Junior',
        permissions: { read: [], write, execute: [] },
        guardrails: { requireApproval: 'all', blockedPaths },
        monitoring: 'continuous',
      },
    ],
    promotionCriteria: {},
    demotionTriggers: [{ trigger: 'failed-test', action: 'demote-to-0', cooldown: '7d' }],
  },
});

describe('globCovers()', () => {
  it.each([
    ['src/**', 'src/a.ts', true],
    ['src/**', 'src/lib/*.ts', true],
    ['**', '.ai-sdlc/**', true],
    ['src/*', 'src/a', true],
    ['.ai-sdlc/**', '**', false],
    ['src/*', 'src/**', false],
    ['src/a', 'src/*', false],
    ['*.ts', 'src/a.ts', false],
    ['a*/**', 'a**', false],
    ['src/a.ts', 'src/aXts', false],
  ])('%s covers %s: %s', (outer, inner, expected) => {
    expect(globCovers(outer, inner)).toBe(expected);
  });
});

describe('checkPolicyConsistency()', () => {
  it('reports an allowed path under a blocked glob as shadowed', () => {
    const [finding, ...rest] = checkPolicyConsistency(policy(['src/secret/a.ts'], ['src/**']));
    expect(rest).toEqual([]);
    expect(finding!.kind).toBe('shadowed');
    expect(finding!.message).toContain('Shadowed rule');
  });

  it('passes a broad allow with a narrower block', () => {
    expect(checkPolicyConsistency(policy(['**'], ['.ai-sdlc/**']))).toEqual([]);
  });

  it('passes a level without blocked paths', () => {
    const doc = policy(['**'], []);
    delete (doc.spec.levels[0]!.guardrails as { blockedPaths?: string[] }).blockedPaths;
    expect(checkPolicyConsistency(doc)).toEqual([]);
  });
});

describe('ai-sdlc validate consistency check', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'policy-consistency-'));
    mkdirSync(join(root, '.ai-sdlc'));
    process.exitCode = undefined;
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
    rmSync(root, { recursive: true, force: true });
  });

  async function validate(doc: unknown): Promise<void> {
    // JSON is valid YAML.
    writeFileSync(join(root, '.ai-sdlc', 'autonomy-policy.yaml'), JSON.stringify(doc));
    const program = new Command().option('--config <dir>').addCommand(validateCommand);
    await program.parseAsync(['--config', join(root, '.ai-sdlc'), 'validate'], { from: 'user' });
  }

  it('exits 1 and names both rule ids and a witness path in the artefact', async () => {
    await validate(policy(['src/**'], ['src/**']));

    expect(process.exitCode).toBe(1);
    const file = join(root, 'compliance', 'policy-consistency', 'autonomy-policy.json');
    const { findings } = JSON.parse(readFileSync(file, 'utf-8'));
    expect(findings).toHaveLength(1);
    expect(findings[0].kind).toBe('contradiction');
    expect(findings[0].ruleIds).toEqual([
      'levels[1].permissions.write[0]',
      'levels[1].guardrails.blockedPaths[0]',
    ]);
    expect(findings[0].witness.path).toBe('src/x/x');
  });

  it('writes no artefact for a valid config', async () => {
    await validate(policy(['**'], ['.ai-sdlc/**']));

    expect(process.exitCode).toBeUndefined();
    expect(existsSync(join(root, 'compliance'))).toBe(false);
  });
});
