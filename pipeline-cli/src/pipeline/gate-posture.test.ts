import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isUntrustedPrGateEngaged, runUcvgCli } from '../cli/ucvg.js';
import { loadGatePosture } from './gate-posture.js';
import { loadSandboxConfig, type HostProbe } from './sandbox-runner.js';
import { classifyTrust } from './trust-classifier.js';

const NO_KVM: HostProbe = { fileExists: () => false, commandSucceeds: () => true };
const KVM: HostProbe = { fileExists: () => true, commandSucceeds: () => true };

function posture(ids: string[], derivedGates?: Record<string, string | boolean>): string {
  const regimes = ids.map((id) => ({ id, attestedBy: 'Legal', attestedAt: '2026-01-01' }));
  const spec = {
    regimes,
    auditExports: [],
    ...(derivedGates
      ? {
          derivedGates: {
            ...derivedGates,
            _notes: Object.fromEntries(Object.keys(derivedGates).map((k) => [k, 'why'])),
          },
        }
      : {}),
  };
  // JSON is valid YAML.
  return JSON.stringify({
    apiVersion: 'ai-sdlc.io/v1alpha1',
    kind: 'CompliancePosture',
    metadata: { name: 'test' },
    spec,
  });
}

describe('compliance posture in the untrusted-PR gate (AISDLC-1929)', () => {
  let dir: string;
  const write = (name: string, content: string, root = dir): void => {
    mkdirSync(join(root, '.ai-sdlc'), { recursive: true });
    writeFileSync(join(root, '.ai-sdlc', name), content);
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'gate-posture-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it.each([
    ['HIPAA', 'hipaa'],
    ['FedRAMP-High', 'fedramp-high'],
    ['PCI-DSS-L1', 'pci-dss-level-1'],
  ])('%s posture forces microvm and refuses a host without it', (id, regime) => {
    write('compliance.yaml', posture([id]));
    write('untrusted-pr-gate.yaml', 'sandboxDriver: docker\ncomplianceRegime: none\n');
    expect(() => loadSandboxConfig(dir, NO_KVM)).toThrow(/"microvm" is unavailable/);
    expect(loadSandboxConfig(dir, KVM).complianceRegime).toBe(regime);
    expect(loadGatePosture(dir)).toEqual({ regime, gateMandatory: true });
  });

  it('keeps the gate-config regime when the posture declares a weaker one', () => {
    write('compliance.yaml', posture(['GDPR']));
    write('untrusted-pr-gate.yaml', 'complianceRegime: hipaa\n');
    expect(loadSandboxConfig(dir, KVM).complianceRegime).toBe('hipaa');
    expect(loadGatePosture(dir)).toEqual({ regime: 'none', gateMandatory: false });
  });

  it('derives the mandatory combination from derivedGates with no regime', () => {
    write(
      'compliance.yaml',
      posture([], { attestationRequired: true, reviewerAuthorityModel: 'allowlist+role' }),
    );
    expect(loadGatePosture(dir).gateMandatory).toBe(true);
    expect(isUntrustedPrGateEngaged(dir, {})).toBe(true);
  });

  it('leaves driver, trust result and flag behaviour unchanged with no posture file', () => {
    write('trusted-reviewers.yaml', 'allowlist:\n  authors:\n    - login: maintainer\n');
    expect(loadSandboxConfig(dir, NO_KVM).sandboxDriver).toBe('docker');
    expect(loadSandboxConfig(dir, NO_KVM).complianceRegime).toBe('none');
    expect(isUntrustedPrGateEngaged(dir, {})).toBe(false);
    expect(isUntrustedPrGateEngaged(dir, { AI_SDLC_UNTRUSTED_PR_GATE: 'on' })).toBe(true);
    expect(classifyTrust({ author: 'stranger', isFork: true, workDir: dir }).classification).toBe(
      classifyTrust({ author: 'stranger', isFork: true }).classification,
    );
  });

  it('never turns the gate off for a posture with the open model', () => {
    write('compliance.yaml', posture(['HIPAA'], { reviewerAuthorityModel: 'open' }));
    expect(isUntrustedPrGateEngaged(dir, {})).toBe(false);
    expect(isUntrustedPrGateEngaged(dir, { AI_SDLC_UNTRUSTED_PR_GATE: '1' })).toBe(true);
  });

  it('throws on an invalid file or unknown regime, flag on or off', () => {
    write('compliance.yaml', 'kind: Nope\n');
    expect(() => isUntrustedPrGateEngaged(dir, {})).toThrow(/CompliancePosture/);
    expect(() => loadSandboxConfig(dir, KVM)).toThrow(/CompliancePosture/);
    write('compliance.yaml', posture(['Made-Up']));
    expect(() => isUntrustedPrGateEngaged(dir, { AI_SDLC_UNTRUSTED_PR_GATE: '1' })).toThrow(
      /Made-Up/,
    );
  });

  it('ignores a posture that exists only in the PR head', () => {
    const git = (...args: string[]): void => {
      execFileSync(
        'git',
        ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args],
        { stdio: 'ignore' },
      );
    };
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'base');
    git('checkout', '-q', '-b', 'head');
    write('compliance.yaml', posture(['HIPAA']));
    git('add', '.ai-sdlc');
    git('commit', '-q', '-m', 'add posture');
    git('checkout', '-q', 'main');
    // The head's objects are in the repository; the base checkout has no posture.
    expect(loadGatePosture(dir)).toEqual({ regime: 'none', gateMandatory: false });
    expect(loadSandboxConfig(dir, NO_KVM).sandboxDriver).toBe('docker');
    expect(isUntrustedPrGateEngaged(dir, {})).toBe(false);
  });

  it('gate-enabled prints the decision and exits non-zero on an invalid posture', async () => {
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
    write('compliance.yaml', posture(['HIPAA']));
    await runUcvgCli(['gate-enabled', '--work-dir', dir]);
    expect(out).toHaveBeenLastCalledWith('true\n');
    write('compliance.yaml', 'kind: Nope\n');
    await expect(runUcvgCli(['gate-enabled', '--work-dir', dir])).rejects.toThrow('exit');
    expect(exit).toHaveBeenCalledWith(1);
  });
});
