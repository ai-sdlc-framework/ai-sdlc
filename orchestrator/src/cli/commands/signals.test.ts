import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSignalsCommand } from './signals.js';

const TEXT = 'Clinical workflow management needs audit trails for compliant data handling';

const DID = `apiVersion: ai-sdlc.io/v1alpha1
kind: DesignIntentDocument
metadata:
  name: fixture-soul
spec:
  stewardship:
    productAuthority: { owner: a, approvalRequired: [a], scope: [soulPurpose.mission] }
    designAuthority: { owner: b, approvalRequired: [b], scope: [brandIdentity] }
  soulPurpose:
    mission:
      value: Clinical workflow management with compliant data handling and audit trails
    designPrinciples:
      - id: trust
        name: Trust
        description: Data handling is visible
        measurableSignals:
          - { id: s1, metric: coverage, threshold: 1, operator: eq }
    scopeBoundaries:
      outOfScope:
        - label: cryptocurrency trading
          identityClass: core
  designSystemRef: { name: fixture-ds }
  triad:
    design: { authority: b }
    engineering: { authority: c }
    product: { authority: a }
`;

const DSB = `apiVersion: ai-sdlc.io/v1alpha1
kind: DesignSystemBinding
metadata:
  name: fixture-ds
spec:
  stewardship:
    designAuthority: { principals: [b], scope: [tokenSchema] }
    engineeringAuthority: { principals: [c], scope: [catalog] }
  designToolAuthority: collaborative
  tokens:
    provider: figma-tokens-studio
    format: w3c-dtcg
    source: { repository: fixture/tokens }
    versionPolicy: minor
  catalog: { provider: storybook-mcp }
  compliance:
    coverage: { minimum: 85 }
`;

let root: string;
let out: string[];

function config(enabled = true, extra = ''): void {
  writeFileSync(
    join(root, '.ai-sdlc', 'signal-ingestion.yaml'),
    `spec:
  enabled: ${enabled}
  tier2SignificanceThreshold:
    { minSignalCount: 1, minUniqueSources: 1, minTier1SignalCount: 1, minClusterAgeDays: 0 }
${extra}`,
  );
}

async function signals(...args: string[]): Promise<string> {
  out = [];
  process.exitCode = 0;
  const program = new Command()
    .option('-c, --config <dir>', '', '.ai-sdlc')
    .option('-f, --format <type>', '', 'table');
  program.addCommand(createSignalsCommand());
  await program.parseAsync(['-c', join(root, '.ai-sdlc'), ...args], { from: 'user' });
  return out.join('\n');
}

const run = async () =>
  JSON.parse(await signals('-f', 'json', 'signals', 'run')) as {
    clusters: Array<{
      signalIds: string[];
      quarantinedSignalIds: string[];
      saBucket: string;
      d1Raw: number;
      d1: number;
      eligibleForD1: boolean;
    }>;
    quarantine: Array<{ decisionId: string }>;
    decisions: Array<{ decision: string }>;
    warnings: string[];
  };

const stateDir = () => join(root, '.ai-sdlc', 'state', 'signals');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'signals-'));
  mkdirSync(join(root, '.ai-sdlc'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  writeFileSync(join(root, '.ai-sdlc', 'did.yaml'), DID);
  writeFileSync(join(root, '.ai-sdlc', 'dsb.yaml'), DSB);
  config();
  vi.stubEnv('AI_SDLC_SIGNAL_INGESTION', '1');
  vi.spyOn(console, 'log').mockImplementation((m: string) => void out.push(m));
  vi.spyOn(console, 'error').mockImplementation((m: string) => void out.push(m));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  process.exitCode = 0;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('ai-sdlc signals', () => {
  it('add then run gives one cluster with a D1 score', async () => {
    const added = await signals('signals', 'add', TEXT, '--attested-by', 'op');
    expect(added).toContain('added manual-');
    const report = await run();
    expect(report.clusters).toHaveLength(1);
    expect(report.clusters[0]!.eligibleForD1).toBe(true);
    expect(report.clusters[0]!.d1).toBe(1);
    expect(await signals('signals', 'run')).toContain('d1=1.000');
  });

  it('refuses the eleventh entry of a day, also from a new process', async () => {
    for (let i = 0; i < 10; i++) {
      await signals('signals', 'add', `${TEXT} ${i}`, '--attested-by', 'op');
      expect(process.exitCode).toBe(0);
    }
    const tsx = fileURLToPath(import.meta.resolve('tsx'));
    const cli = fileURLToPath(new URL('../index.ts', import.meta.url));
    let stderr = '';
    try {
      execFileSync(
        process.execPath,
        ['--import', tsx, cli, '-c', '.ai-sdlc', 'signals', 'add', 'x', '--attested-by', 'op'],
        { cwd: root, encoding: 'utf8', stdio: 'pipe' },
      );
    } catch (err) {
      stderr = (err as { stderr: string }).stderr;
    }
    expect(stderr).toContain('manual-signal-rate-limit-exceeded');
    expect(await signals('signals', 'add', 'x', '--attested-by', 'op')).toContain(
      'manual-signal-rate-limit-exceeded',
    );
    await signals('signals', 'add', 'x', '--attested-by', 'another');
    expect(process.exitCode).toBe(0);
  }, 60_000);

  it('keeps a quarantined signal out of D1 until it is released', async () => {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    config(true, '  manualEntry: { dailyCapPerOperator: 0 }\n');
    for (let day = 0; day < 8; day++) {
      await signals('signals', 'add', TEXT, '--attested-by', 'op', '--observed-at', ago(day + 0.5));
    }
    const before = (await run()).clusters[0]!.d1Raw;
    for (let i = 0; i < 5; i++) await signals('signals', 'add', TEXT, '--attested-by', 'op');

    const flooded = await run();
    expect(flooded.decisions.map((d) => d.decision)).toContain('signal-flooding-detected');
    expect(flooded.clusters[0]!.quarantinedSignalIds).toHaveLength(5);
    expect(flooded.clusters[0]!.d1Raw).toBeCloseTo(before, 3);

    const later = await run();
    expect(later.clusters[0]!.quarantinedSignalIds).toHaveLength(5);
    expect(later.decisions.map((d) => d.decision)).not.toContain('signal-flooding-detected');

    const id = later.quarantine[0]!.decisionId;
    expect(await signals('signals', 'unquarantine', id)).toContain('released 5');
    const released = await run();
    expect(released.clusters[0]!.quarantinedSignalIds).toHaveLength(0);
    expect(released.clusters[0]!.d1Raw).toBeGreaterThan(before + 1);
    expect(await signals('signals', 'unquarantine', id)).toContain('no quarantine');
  });

  it('does not quarantine one entry after a quiet week', async () => {
    const observedAt = new Date(Date.now() - 28 * 86_400_000).toISOString();
    await signals('signals', 'add', TEXT, '--attested-by', 'op', '--observed-at', observedAt);
    await signals('signals', 'add', TEXT, '--attested-by', 'op');
    const report = await run();
    expect(report.decisions.map((d) => d.decision)).not.toContain('signal-flooding-detected');
    expect(report.clusters.flatMap((c) => c.quarantinedSignalIds)).toEqual([]);
  });

  it('excludes and lists an out-of-scope cluster, leaving none pending', async () => {
    await signals('signals', 'add', TEXT, '--attested-by', 'op');
    await signals('signals', 'add', 'Please add cryptocurrency trading', '--attested-by', 'op');
    const report = await run();
    expect(report.clusters).toHaveLength(2);
    expect(report.clusters.map((c) => c.saBucket)).not.toContain('pending');
    const excluded = report.clusters.filter((c) => c.saBucket === 'out-of-scope');
    expect(excluded).toHaveLength(1);
    expect(excluded[0]!.eligibleForD1).toBe(false);
    expect(await signals('signals', 'run')).toContain('(out-of-scope)');
    // Both runs found it; the Decision Catalog holds one record.
    const events = join(root, '.ai-sdlc', '_decisions', 'events');
    const scopes = readdirSync(events).map(
      (f) => (JSON.parse(readFileSync(join(events, f), 'utf8')) as { scope: string }).scope,
    );
    expect(scopes.filter((s) => s.includes('signal-out-of-scope'))).toHaveLength(1);
  });

  it('refuses a region-tagged signal under a residency regime', async () => {
    writeFileSync(
      join(root, '.ai-sdlc', 'compliance.yaml'),
      `apiVersion: ai-sdlc.io/v1alpha1
kind: CompliancePosture
metadata: { name: p }
spec:
  regimes:
    - { id: GDPR, attestedBy: a, attestedAt: '2026-01-01' }
  auditExports: []
`,
    );
    await signals('signals', 'add', TEXT, '--attested-by', 'op', '--region', 'us');
    const report = await run();
    expect(report.clusters).toHaveLength(0);
    expect(report.decisions.map((d) => d.decision)).toContain('signal-residency-violation');
  });

  it('leaves clusters pending without a DID and rejects an unknown one', async () => {
    await signals('signals', 'add', TEXT, '--attested-by', 'op');
    expect(await signals('signals', 'run', '--did', 'nope')).toContain('no DesignIntentDocument');
    rmSync(join(root, '.ai-sdlc', 'did.yaml'));
    const report = await run();
    expect(report.clusters[0]!.saBucket).toBe('pending');
    expect(report.warnings[0]).toContain('no DesignIntentDocument');
  });

  it('writes nothing when disabled by config or by the flag', async () => {
    for (const disable of [() => config(false), () => vi.stubEnv('AI_SDLC_SIGNAL_INGESTION', '')]) {
      config();
      vi.stubEnv('AI_SDLC_SIGNAL_INGESTION', '1');
      disable();
      for (const args of [['add', TEXT], ['run'], ['unquarantine', 'flooding-x']]) {
        expect(await signals('signals', ...args)).toContain('disabled');
      }
      expect(existsSync(join(root, '.ai-sdlc', 'state'))).toBe(false);
      expect(existsSync(join(root, '.ai-sdlc', '_decisions'))).toBe(false);
    }
  });

  it('keeps the persistence directory out of git', async () => {
    await signals('signals', 'add', TEXT, '--attested-by', 'op');
    await run();
    const file = join(stateDir(), 'signals.jsonl');
    expect(existsSync(file)).toBe(true);
    execFileSync('git', ['check-ignore', '-q', file], { cwd: root });
    const status = execFileSync('git', ['status', '--porcelain', '-uall'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(status).not.toContain('state/signals');
  });

  it('records the committer and evidence, and rejects bad input', async () => {
    vi.stubEnv('GIT_COMMITTER_EMAIL', 'dev@example.com');
    vi.stubEnv('GIT_COMMITTER_NAME', 'Dev');
    vi.stubEnv('GIT_COMMITTER_DATE', '@1700000000 +0000');
    await signals('signals', 'add', TEXT, '--evidence-url', 'https://example.com/a');
    const record = JSON.parse(readFileSync(join(stateDir(), 'signals.jsonl'), 'utf8'));
    expect(record).toMatchObject({
      attestedBy: 'dev@example.com',
      attestedAtIso: '2023-11-14T22:13:20.000Z',
      evidenceUrl: 'https://example.com/a',
    });
    expect(await signals('signals', 'add', ' ')).toContain('empty');
    expect(await signals('signals', 'add', 'x', '--observed-at', 'soon')).toContain('invalid');
    expect(await signals('signals', 'add', 'x', '--attested-by', '')).toContain(
      'manual-signal-incomplete',
    );
    config(true, '  manualEntry: { evidenceUrlOptional: false }\n');
    expect(await signals('signals', 'add', 'x', '--evidence-url', 'u')).toContain('not accepted');
  });
});
