/**
 * Tests for the `ai-sdlc doctor` check registry (AISDLC-578).
 *
 * Every fixture uses `mkdtempSync` under `os.tmpdir()` — never a shared
 * `/tmp` marker path — and is cleaned up in `afterEach`
 * (see feedback_shared_tmp_marker_dir_pollution.md). All subprocess calls
 * (`node ... --print`, `npm view`, `bash install-runtime-deps.sh`) are
 * driven through a stubbed `runCommand` — no real network, no real `gh`
 * or `npm` process.
 */

import { ensureWebhookSecretFile, webhookSecretPath } from '@ai-sdlc/pipeline-cli/webhook-secret';
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
  readFileSync,
  chmodSync,
  utimesSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { registerJudgmentDefinition, type JudgmentDefinition } from '@ai-sdlc/reference';
import {
  DOCTOR_CHECKS,
  buildProductionCheckAdapters,
  resolvePluginDir,
  resolvePluginInstall,
  describeResolvedPluginInstall,
  checkPluginVersion,
  checkRuntimeDepsPins,
  fixRuntimeDepsPins,
  checkManifestsAgree,
  fixManifestsAgree,
  checkPluginInstallAmbiguity,
  checkReviewerAttributionResolver,
  checkAttestationGovernanceCheck,
  checkRequiredContextsPosted,
  checkMarketplaceCatalogDrift,
  checkNpmDistTagReachability,
  checkUsageIngest,
  checkContextRetrieval,
  checkIdleSessions,
  idlePollingMinutes,
  checkOrphanedVitestWorkers,
  parseEtimeSeconds,
  checkJudgmentLayer,
  checkRuntimeGitignore,
  fixRuntimeGitignore,
  checkHierarchyLaunchEnv,
  checkVscodeHierarchyTerminals,
  fixVscodeHierarchyTerminals,
  checkHierarchyModule,
  checkStaleRepoBuild,
  type DoctorCheckResult,
  checkGhAuth,
  checkBacklogTasks,
  fixBacklogTasks,
  checkWebhookConfig,
  checkSchedulerAlive,
  checkNodeVersion,
  checkReviewConfig,
  checkMemoryDirectory,
  MEMORY_DIR_FIX_LINE,
  checkLeasePushPreflight,
  checkCiQueue,
  checkWorktreeHooks,
  checkUntrackedReviewLedgers,
  checkPipelineOwnedNotIgnored,
  checkBacklogDriftWarnings,
  fixUntrackedReviewLedgers,
  checkParentCheckoutState,
  checkHookEnvHygiene,
  readHookEnvHygiene,
  checkConfigManifest,
  checkWorkflowDocument,
  checkKnowledgeBackend,
  fixConfigManifest,
  fixWorktreeHooks,
  checkForcePushPolicy,
  checkMergePolicy,
  checkPluginInstallEntries,
  readForcePushPolicy,
  runDoctorChecks,
  runDoctorFixes,
  summarizeDoctorResults,
  renderFullDoctorReport,
  REVIEW_POLICY_DOC,
  REVIEW_POLICY_INIT_LINE,
  type DoctorCheckAdapters,
  type DoctorRunContext,
} from './doctor-checks.js';
import { SPAWN_FAILED_EXIT_CODE, buildProductionDoctorAdapters } from './doctor.js';
import { cleanGitEnv } from '../../runtime/git-env.js';
import { RUNTIME_GITIGNORE_PATHS } from '../../runtime-gitignore.js';
import { setClock } from '../../clock.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'ai-sdlc-doctor-checks-test-'));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

/** A hermetic adapter set backed by the real fs under `tmpDir`, with an injectable runCommand/env/home. */
function makeAdapters(overrides: Partial<DoctorCheckAdapters> = {}): DoctorCheckAdapters {
  return {
    exists: (p) => existsSync(p),
    readFile: (p) => {
      try {
        return readFileSync(p, 'utf-8');
      } catch {
        return null;
      }
    },
    writeFile: (p, content) => {
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, content, 'utf-8');
    },
    listDir: () => [],
    homeDir: () => join(tmpDir, '__home__'),
    env: {},
    runCommand: () => ({ stdout: '', exitCode: 1 }),
    ...overrides,
  };
}

function makeCtx(adapters: DoctorCheckAdapters, projectDir = tmpDir): DoctorRunContext {
  return { projectDir, adapters };
}

function writePluginManifests(
  pluginDir: string,
  opts: {
    rootRuntimeDeps?: Record<string, string>;
    nestedRuntimeDeps?: Record<string, string>;
    rootVersion?: string;
    nestedVersion?: string;
    withHooksScript?: boolean;
    withStaleScript?: boolean;
  } = {},
): void {
  const {
    rootRuntimeDeps = {},
    nestedRuntimeDeps,
    rootVersion = '1.0.0',
    nestedVersion,
    withHooksScript = false,
    withStaleScript = false,
  } = opts;
  mkdirSync(join(pluginDir, '.claude-plugin'), { recursive: true });
  mkdirSync(join(pluginDir, 'hooks'), { recursive: true });
  mkdirSync(join(pluginDir, 'scripts'), { recursive: true });

  writeFileSync(
    join(pluginDir, 'plugin.json'),
    JSON.stringify({ version: rootVersion, runtimeDependencies: rootRuntimeDeps }),
  );
  writeFileSync(
    join(pluginDir, '.claude-plugin', 'plugin.json'),
    JSON.stringify({
      version: nestedVersion ?? rootVersion,
      runtimeDependencies: nestedRuntimeDeps ?? rootRuntimeDeps,
    }),
  );
  if (withHooksScript) {
    writeFileSync(join(pluginDir, 'hooks', 'check-plugin-version.js'), '// fake\n');
  }
  if (withStaleScript) {
    writeFileSync(join(pluginDir, 'scripts', 'check-stale-runtime-deps.mjs'), '// fake\n');
  }
}

// ── resolvePluginDir ───────────────────────────────────────────────────

describe('resolvePluginDir', () => {
  it('returns undefined when no candidate has a plugin.json', () => {
    const ctx = makeCtx(makeAdapters());
    expect(resolvePluginDir(ctx)).toBeUndefined();
  });

  it('resolves CLAUDE_PLUGIN_ROOT first when set and valid', () => {
    const envRoot = join(tmpDir, 'env-plugin');
    writePluginManifests(envRoot);
    const ctx = makeCtx(makeAdapters({ env: { CLAUDE_PLUGIN_ROOT: envRoot } }));
    expect(resolvePluginDir(ctx)).toBe(envRoot);
  });

  it('falls back to <projectDir>/ai-sdlc-plugin', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir);
    const ctx = makeCtx(makeAdapters());
    expect(resolvePluginDir(ctx)).toBe(pluginDir);
  });

  it('falls back to <projectDir>/node_modules/ai-sdlc-plugin', () => {
    const pluginDir = join(tmpDir, 'node_modules', 'ai-sdlc-plugin');
    writePluginManifests(pluginDir);
    const ctx = makeCtx(makeAdapters());
    expect(resolvePluginDir(ctx)).toBe(pluginDir);
  });

  it('scans the marketplace cache, picking the SEMVER-highest version dir (not lexical)', () => {
    const homeDir = join(tmpDir, 'home');
    const cacheRoot = join(homeDir, '.claude', 'plugins', 'cache');
    const v1 = join(cacheRoot, 'acme-marketplace', 'ai-sdlc', '0.1.0');
    const v2 = join(cacheRoot, 'acme-marketplace', 'ai-sdlc', '0.2.0');
    writePluginManifests(v1);
    writePluginManifests(v2);

    const ctx = makeCtx(
      makeAdapters({
        homeDir: () => homeDir,
        listDir: (p) => {
          if (p === cacheRoot) return ['acme-marketplace'];
          if (p === join(cacheRoot, 'acme-marketplace', 'ai-sdlc')) return ['0.1.0', '0.2.0'];
          return [];
        },
      }),
    );
    expect(resolvePluginDir(ctx)).toBe(v2);
  });

  it('AISDLC-586 regression: picks 0.18.0 over 0.9.0 (lexical sort would pick 0.9.0 since "9">"1")', () => {
    const homeDir = join(tmpDir, 'home');
    const cacheRoot = join(homeDir, '.claude', 'plugins', 'cache');
    const stale = join(cacheRoot, 'ai-sdlc-local', 'ai-sdlc', '0.9.0');
    const current = join(cacheRoot, 'ai-sdlc-local', 'ai-sdlc', '0.18.0');
    writePluginManifests(stale, { rootVersion: '0.9.2' });
    writePluginManifests(current, { rootVersion: '0.18.0' });

    const ctx = makeCtx(
      makeAdapters({
        homeDir: () => homeDir,
        listDir: (p) => {
          if (p === cacheRoot) return ['ai-sdlc-local'];
          if (p === join(cacheRoot, 'ai-sdlc-local', 'ai-sdlc')) return ['0.9.0', '0.18.0'];
          return [];
        },
      }),
    );

    const install = resolvePluginInstall(ctx);
    expect(install?.path).toBe(current);
    expect(install?.version).toBe('0.18.0');
    expect(install?.source).toBe('marketplace');
  });

  it('AISDLC-586: prefers the marketplace install over a repo-local dev checkout that shares a project root', () => {
    const homeDir = join(tmpDir, 'home');
    const cacheRoot = join(homeDir, '.claude', 'plugins', 'cache');
    const marketplaceDir = join(cacheRoot, 'ai-sdlc-local', 'ai-sdlc', '0.18.0');
    writePluginManifests(marketplaceDir, { rootVersion: '0.18.0' });

    const repoLocalDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(repoLocalDir, { rootVersion: '0.9.2' });

    const ctx = makeCtx(
      makeAdapters({
        homeDir: () => homeDir,
        listDir: (p) => {
          if (p === cacheRoot) return ['ai-sdlc-local'];
          if (p === join(cacheRoot, 'ai-sdlc-local', 'ai-sdlc')) return ['0.18.0'];
          return [];
        },
      }),
    );

    const install = resolvePluginInstall(ctx);
    expect(install?.source).toBe('marketplace');
    expect(install?.path).toBe(marketplaceDir);
  });

  it('AISDLC-586: adopter node_modules install is audited when no env/marketplace candidate exists', () => {
    const pluginDir = join(tmpDir, 'node_modules', 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { rootVersion: '1.5.0' });
    const ctx = makeCtx(makeAdapters());
    const install = resolvePluginInstall(ctx);
    expect(install?.source).toBe('node_modules');
    expect(install?.path).toBe(pluginDir);
    expect(install?.version).toBe('1.5.0');
  });

  it('AISDLC-586: CLAUDE_PLUGIN_ROOT is reported with source "env" and its version', () => {
    const envRoot = join(tmpDir, 'env-plugin');
    writePluginManifests(envRoot, { rootVersion: '0.21.0' });
    const ctx = makeCtx(makeAdapters({ env: { CLAUDE_PLUGIN_ROOT: envRoot } }));
    const install = resolvePluginInstall(ctx);
    expect(install).toEqual({ path: envRoot, version: '0.21.0', source: 'env' });
  });

  it('AISDLC-586: falls back to repo-local dev checkout only when nothing else resolves', () => {
    const repoLocalDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(repoLocalDir, { rootVersion: '0.9.2' });
    const ctx = makeCtx(makeAdapters());
    const install = resolvePluginInstall(ctx);
    expect(install?.source).toBe('repo-local');
    expect(install?.path).toBe(repoLocalDir);
  });
});

// ── checkPluginInstallAmbiguity (AISDLC-586) ──────────────────────────

describe('checkPluginInstallAmbiguity', () => {
  it('passes when no repo-local checkout exists', () => {
    const result = checkPluginInstallAmbiguity(makeCtx(makeAdapters()));
    expect(result.severity).toBe('pass');
  });

  it('passes when no marketplace install exists (repo-local only)', () => {
    const repoLocalDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(repoLocalDir, { rootVersion: '0.9.2' });
    const result = checkPluginInstallAmbiguity(makeCtx(makeAdapters()));
    expect(result.severity).toBe('pass');
  });

  it('passes when repo-local and marketplace installs agree on version', () => {
    const homeDir = join(tmpDir, 'home');
    const cacheRoot = join(homeDir, '.claude', 'plugins', 'cache');
    const marketplaceDir = join(cacheRoot, 'ai-sdlc-local', 'ai-sdlc', '0.18.0');
    writePluginManifests(marketplaceDir, { rootVersion: '0.18.0' });
    const repoLocalDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(repoLocalDir, { rootVersion: '0.18.0' });

    const result = checkPluginInstallAmbiguity(
      makeCtx(
        makeAdapters({
          homeDir: () => homeDir,
          listDir: (p) => {
            if (p === cacheRoot) return ['ai-sdlc-local'];
            if (p === join(cacheRoot, 'ai-sdlc-local', 'ai-sdlc')) return ['0.18.0'];
            return [];
          },
        }),
      ),
    );
    expect(result.severity).toBe('pass');
  });

  it('WARNs naming both paths+versions when repo-local and marketplace disagree', () => {
    const homeDir = join(tmpDir, 'home');
    const cacheRoot = join(homeDir, '.claude', 'plugins', 'cache');
    const marketplaceDir = join(cacheRoot, 'ai-sdlc-local', 'ai-sdlc', '0.18.0');
    writePluginManifests(marketplaceDir, { rootVersion: '0.18.0' });
    const repoLocalDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(repoLocalDir, { rootVersion: '0.9.2' });

    const result = checkPluginInstallAmbiguity(
      makeCtx(
        makeAdapters({
          homeDir: () => homeDir,
          listDir: (p) => {
            if (p === cacheRoot) return ['ai-sdlc-local'];
            if (p === join(cacheRoot, 'ai-sdlc-local', 'ai-sdlc')) return ['0.18.0'];
            return [];
          },
        }),
      ),
    );
    expect(result.severity).toBe('warn');
    expect(result.title).toContain(repoLocalDir);
    expect(result.title).toContain('0.9.2');
    expect(result.title).toContain(marketplaceDir);
    expect(result.title).toContain('0.18.0');
    expect(result.anonymizableEvidence).toEqual({
      repoLocalVersion: '0.9.2',
      marketplaceVersion: '0.18.0',
    });
  });
});

// ── checkReviewerAttributionResolver (AISDLC-623) ─────────────────────

describe('checkReviewerAttributionResolver', () => {
  it('passes (skip) when no plugin install is detected at all', () => {
    const result = checkReviewerAttributionResolver(makeCtx(makeAdapters()));
    expect(result.severity).toBe('pass');
    expect(result.title).toMatch(/no plugin install detected/);
  });

  it('passes when resolve-transcript-task-id.sh is bundled under the resolved plugin install scripts/', () => {
    const repoLocalDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(repoLocalDir);
    writeFileSync(
      join(repoLocalDir, 'scripts', 'resolve-transcript-task-id.sh'),
      '#!/usr/bin/env bash\n',
    );

    const result = checkReviewerAttributionResolver(makeCtx(makeAdapters()));
    expect(result.severity).toBe('pass');
    expect(result.title).toMatch(/bundled with the plugin install/);
  });

  it('WARNs (not fails) when the resolver script is missing from an otherwise-installed plugin', () => {
    const repoLocalDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(repoLocalDir);
    // writePluginManifests creates scripts/ but not resolve-transcript-task-id.sh — simulates a stale/partial bundle.

    const result = checkReviewerAttributionResolver(makeCtx(makeAdapters()));
    expect(result.severity).toBe('warn');
    expect(result.title).toMatch(/resolve-transcript-task-id\.sh not found/);
    expect(result.remediation).toMatch(/plugin uninstall ai-sdlc/);
    expect(result.anonymizableEvidence).toMatchObject({ installSource: 'repo-local' });
  });

  it('resolves against the marketplace install (not a stale repo-local checkout) when both exist', () => {
    const homeDir = join(tmpDir, 'home');
    const cacheRoot = join(homeDir, '.claude', 'plugins', 'cache');
    const marketplaceDir = join(cacheRoot, 'ai-sdlc-local', 'ai-sdlc', '0.18.0');
    writePluginManifests(marketplaceDir, { rootVersion: '0.18.0' });
    writeFileSync(
      join(marketplaceDir, 'scripts', 'resolve-transcript-task-id.sh'),
      '#!/usr/bin/env bash\n',
    );
    const repoLocalDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(repoLocalDir, { rootVersion: '0.9.2' });
    // repo-local intentionally has NO resolver script — proves the check audits marketplace, not repo-local.

    const result = checkReviewerAttributionResolver(
      makeCtx(
        makeAdapters({
          homeDir: () => homeDir,
          listDir: (p) => {
            if (p === cacheRoot) return ['ai-sdlc-local'];
            if (p === join(cacheRoot, 'ai-sdlc-local', 'ai-sdlc')) return ['0.18.0'];
            return [];
          },
        }),
      ),
    );
    expect(result.severity).toBe('pass');
  });
});

// ── describeResolvedPluginInstall / report header (AISDLC-586) ───────

describe('describeResolvedPluginInstall', () => {
  it('names the audited install path + marketplace version', () => {
    const line = describeResolvedPluginInstall({
      path: '/home/op/.claude/plugins/cache/ai-sdlc-local/ai-sdlc/0.18.0',
      version: '0.18.0',
      source: 'marketplace',
    });
    expect(line).toBe(
      'Auditing: /home/op/.claude/plugins/cache/ai-sdlc-local/ai-sdlc/0.18.0 (marketplace v0.18.0)',
    );
  });

  it('names a dev checkout distinctly from a marketplace install', () => {
    const line = describeResolvedPluginInstall({
      path: '/repo/ai-sdlc-plugin',
      version: '0.9.2',
      source: 'repo-local',
    });
    expect(line).toBe('Auditing: /repo/ai-sdlc-plugin (dev checkout v0.9.2)');
  });

  it('reports "no plugin install detected" when nothing resolved', () => {
    expect(describeResolvedPluginInstall(undefined)).toBe('Auditing: no plugin install detected');
  });
});

// ── checkPluginVersion (check 1) ──────────────────────────────────────

describe('checkPluginVersion', () => {
  it('warns when no plugin is installed', () => {
    const result = checkPluginVersion(makeCtx(makeAdapters()));
    expect(result.severity).toBe('warn');
    expect(result.remediation).toContain('/plugin install ai-sdlc');
  });

  it('warns when the plugin is found but hooks/check-plugin-version.js is missing', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { withHooksScript: false });
    const result = checkPluginVersion(makeCtx(makeAdapters()));
    expect(result.severity).toBe('warn');
    expect(result.title).toContain('missing');
  });

  it('passes when the hook reports up to date', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { withHooksScript: true });
    const result = checkPluginVersion(
      makeCtx(
        makeAdapters({
          runCommand: () => ({
            stdout:
              'ai-sdlc plugin\n- Installed: v1.0.0\n- Latest: v1.0.0\n- Status: ✓ up to date\n',
            exitCode: 0,
          }),
        }),
      ),
    );
    expect(result.severity).toBe('pass');
    expect(result.id).toBe('plugin-version');
  });

  it('warns (not fails) when the hook reports staleness', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { withHooksScript: true });
    const result = checkPluginVersion(
      makeCtx(
        makeAdapters({
          runCommand: () => ({
            stdout:
              'ai-sdlc plugin\n- Installed: v1.0.0\n- Latest: v1.1.0\n- Status: ⚠ stale — run /plugin update ai-sdlc && /reload-plugins\n',
            exitCode: 0,
          }),
        }),
      ),
    );
    expect(result.severity).toBe('warn');
    expect(result.remediation).toContain('/plugin update ai-sdlc');
    expect(result.anonymizableEvidence).toEqual({ installed: '1.0.0', latest: '1.1.0' });
  });

  it('warns when the hook output is unparseable/unreachable', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { withHooksScript: true });
    const result = checkPluginVersion(
      makeCtx(makeAdapters({ runCommand: () => ({ stdout: '', exitCode: 1 }) })),
    );
    expect(result.severity).toBe('warn');
  });
});

// ── checkRuntimeDepsPins + fix (check 2) ──────────────────────────────

describe('checkRuntimeDepsPins', () => {
  it('warns when no plugin is installed', () => {
    const results = checkRuntimeDepsPins(makeCtx(makeAdapters()));
    expect(results).toHaveLength(1);
    expect(results[0].severity).toBe('warn');
  });

  it('flags a caret-0.x pin as a caret trap', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, {
      rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^0.19.0' },
    });
    const results = checkRuntimeDepsPins(makeCtx(makeAdapters()));
    const trap = results.find((r) => r.id.startsWith('runtime-deps-caret-trap'));
    expect(trap).toBeTruthy();
    expect(trap!.severity).toBe('warn');
    expect(trap!.title).toContain('^0.19.0');
  });

  it('renders an accurate exact-patch message for a ^0.0.x caret trap', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, {
      rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^0.0.5' },
    });
    const results = checkRuntimeDepsPins(makeCtx(makeAdapters()));
    const trap = results.find((r) => r.id.startsWith('runtime-deps-caret-trap'));
    expect(trap).toBeTruthy();
    expect(trap!.severity).toBe('warn');
    expect(trap!.title).toContain('exact patch');
    expect(trap!.title).toContain('^0.0.5');
    // Must NOT claim the (inaccurate) "excludes the next minor" framing.
    expect(trap!.title).not.toContain('next minor');
  });

  it('does NOT flag a >=1.0.0 or ^1.x pin', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, {
      rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^1.2.0' },
    });
    const results = checkRuntimeDepsPins(makeCtx(makeAdapters()));
    expect(results.some((r) => r.id.startsWith('runtime-deps-caret-trap'))).toBe(false);
    expect(results.some((r) => r.severity === 'pass')).toBe(true);
  });

  it('surfaces stale-pin lines from check-stale-runtime-deps.mjs', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, {
      rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^0.20.0' },
      withStaleScript: true,
    });
    const results = checkRuntimeDepsPins(
      makeCtx(
        makeAdapters({
          runCommand: (cmd, args) => {
            if (cmd === 'node' && args[0].includes('check-stale-runtime-deps.mjs')) {
              return { stdout: '@ai-sdlc/orchestrator\t0.20.0\t0.20.1\t^0.20.0\n', exitCode: 0 };
            }
            return { stdout: '', exitCode: 1 };
          },
        }),
      ),
    );
    const stale = results.find((r) => r.id === 'runtime-deps-stale:@ai-sdlc/orchestrator');
    expect(stale).toBeTruthy();
    expect(stale!.severity).toBe('warn');
    expect(stale!.title).toContain('0.20.1');
  });

  it('reports pass with no caret traps and no stale pins', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^1.0.0' } });
    const results = checkRuntimeDepsPins(makeCtx(makeAdapters()));
    expect(results).toHaveLength(1);
    expect(results[0].severity).toBe('pass');
  });

  it('reports fail when plugin.json is invalid JSON', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(join(pluginDir, 'plugin.json'), 'not json');
    const results = checkRuntimeDepsPins(makeCtx(makeAdapters()));
    expect(results[0].severity).toBe('fail');
  });
});

describe('fixRuntimeDepsPins', () => {
  it('is a no-op (skipped) when no plugin is found', () => {
    const fix = fixRuntimeDepsPins(makeCtx(makeAdapters()));
    expect(fix.applied).toBe(false);
  });

  it('runs install-runtime-deps.sh when present and reports applied', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir);
    mkdirSync(join(pluginDir, 'scripts'), { recursive: true });
    writeFileSync(join(pluginDir, 'scripts', 'install-runtime-deps.sh'), '#!/bin/bash\n');

    const fix = fixRuntimeDepsPins(
      makeCtx(makeAdapters({ runCommand: () => ({ stdout: '', exitCode: 0 }) })),
    );
    expect(fix.applied).toBe(true);
  });

  it('is idempotent — running twice both report the same outcome', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir);
    mkdirSync(join(pluginDir, 'scripts'), { recursive: true });
    writeFileSync(join(pluginDir, 'scripts', 'install-runtime-deps.sh'), '#!/bin/bash\n');

    const ctx = makeCtx(makeAdapters({ runCommand: () => ({ stdout: '', exitCode: 0 }) }));
    const first = fixRuntimeDepsPins(ctx);
    const second = fixRuntimeDepsPins(ctx);
    expect(first).toEqual(second);
  });
});

// ── checkManifestsAgree + fix (check 3) ───────────────────────────────

describe('checkManifestsAgree', () => {
  it('warns when no plugin is installed', () => {
    const result = checkManifestsAgree(makeCtx(makeAdapters()));
    expect(result.severity).toBe('warn');
  });

  it('passes when both manifests agree', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { rootVersion: '1.2.3' });
    const result = checkManifestsAgree(makeCtx(makeAdapters()));
    expect(result.severity).toBe('pass');
  });

  it('fails when versions disagree', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { rootVersion: '1.2.3', nestedVersion: '1.2.2' });
    const result = checkManifestsAgree(makeCtx(makeAdapters()));
    expect(result.severity).toBe('fail');
    expect(result.title).toContain('version');
  });

  it('fails when runtimeDependencies disagree', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, {
      rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^1.0.0' },
      nestedRuntimeDeps: { '@ai-sdlc/orchestrator': '^0.9.0' },
    });
    const result = checkManifestsAgree(makeCtx(makeAdapters()));
    expect(result.severity).toBe('fail');
    expect(result.title).toContain('runtimeDependencies');
  });
});

describe('fixManifestsAgree', () => {
  it('copies root plugin.json over the nested manifest and is idempotent', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { rootVersion: '2.0.0', nestedVersion: '1.0.0' });
    const ctx = makeCtx(makeAdapters());

    const before = checkManifestsAgree(ctx);
    expect(before.severity).toBe('fail');

    const fix = fixManifestsAgree(ctx);
    expect(fix.applied).toBe(true);

    const after = checkManifestsAgree(ctx);
    expect(after.severity).toBe('pass');

    // Re-running the fix on already-synced manifests is a no-op write.
    const secondFix = fixManifestsAgree(ctx);
    expect(secondFix.applied).toBe(true);
    expect(checkManifestsAgree(ctx).severity).toBe('pass');
  });
});

describe('fixManifestsAgree outside the repository (AISDLC-1240)', () => {
  it('refuses to write outside projectDir and prints the path and command', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { rootVersion: '2.0.0', nestedVersion: '1.0.0' });
    const writes: string[] = [];
    const adapters = makeAdapters({
      writeFile: (p) => void writes.push(p),
      env: { CLAUDE_PLUGIN_ROOT: pluginDir },
    });
    const project = join(tmpDir, 'elsewhere');
    mkdirSync(project, { recursive: true });
    const fix = fixManifestsAgree(makeCtx(adapters, project));
    expect(fix.applied).toBe(false);
    expect(writes).toEqual([]);
    expect(fix.detail).toContain(join(pluginDir, '.claude-plugin', 'plugin.json'));
    expect(fix.detail).toContain('cp "');
  });
});

// ── checkAttestationGovernanceCheck (check 7, reuse of AISDLC-560) ────

describe('checkAttestationGovernanceCheck target branch (AISDLC-1283)', () => {
  const protectionBody = JSON.stringify({
    required_pull_request_reviews: { required_approving_review_count: 1 },
    required_status_checks: { contexts: ['ai-sdlc/pr-ready'] },
  });
  const run = (view: string) => {
    const apiPaths: string[] = [];
    const result = checkAttestationGovernanceCheck(
      makeCtx(
        makeAdapters({
          exists: (p) =>
            p.includes('trusted-reviewers.yaml') || p.includes('.ai-sdlc/attestations'),
          runCommand: (cmd, args) => {
            if (args[0] === 'repo') return { stdout: view, exitCode: 0 };
            if (args[0] === 'api') {
              apiPaths.push(args[1]);
              return { stdout: protectionBody, exitCode: 0 };
            }
            return { stdout: '', exitCode: 1 };
          },
        }),
      ),
    );
    return { result, apiPaths };
  };

  it('reads protection from the default branch (master), same verdict as main', () => {
    const { result, apiPaths } = run('acme/widgets master');
    expect(apiPaths).toEqual(['repos/acme/widgets/branches/master/protection']);
    expect(result.severity).toBe('pass');
  });

  it('uses spec.branching.targetBranch over the default branch', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doctor-target-'));
    mkdirSync(join(dir, '.ai-sdlc'), { recursive: true });
    writeFileSync(
      join(dir, '.ai-sdlc', 'pipeline.yaml'),
      'spec:\n  branching:\n    targetBranch: develop\n',
    );
    const apiPaths: string[] = [];
    checkAttestationGovernanceCheck(
      makeCtx(
        makeAdapters({
          runCommand: (cmd, args) => {
            if (args[0] === 'repo') return { stdout: 'acme/widgets main', exitCode: 0 };
            apiPaths.push(args[1]);
            return { stdout: protectionBody, exitCode: 0 };
          },
        }),
        dir,
      ),
    );
    rmSync(dir, { recursive: true, force: true });
    expect(apiPaths).toEqual(['repos/acme/widgets/branches/develop/protection']);
  });

  it('falls back to main when gh reports no default branch', () => {
    const { apiPaths } = run('acme/widgets');
    expect(apiPaths).toEqual(['repos/acme/widgets/branches/main/protection']);
  });
});

describe('checkAttestationGovernanceCheck', () => {
  it('passes when checkAttestationGovernance reports fully-configured', () => {
    const result = checkAttestationGovernanceCheck(
      makeCtx(
        makeAdapters({
          exists: (p) =>
            p.includes('trusted-reviewers.yaml') || p.includes('.ai-sdlc/attestations'),
          runCommand: (cmd, args) => {
            if (args[0] === 'repo') return { stdout: 'acme/widgets', exitCode: 0 };
            if (args[0] === 'api') {
              return {
                stdout: JSON.stringify({
                  required_pull_request_reviews: { required_approving_review_count: 1 },
                  required_status_checks: { contexts: ['ai-sdlc/pr-ready'] },
                }),
                exitCode: 0,
              };
            }
            return { stdout: '', exitCode: 1 };
          },
        }),
      ),
    );
    expect(result.severity).toBe('pass');
  });

  it('warns when neither artifacts nor enforcement are present', () => {
    const result = checkAttestationGovernanceCheck(makeCtx(makeAdapters()));
    expect(result.severity).toBe('warn');
  });

  it('fails when branch protection requires ai-sdlc/attestation directly (AISDLC-388 misconfiguration)', () => {
    const result = checkAttestationGovernanceCheck(
      makeCtx(
        makeAdapters({
          exists: (p) => p.includes('trusted-reviewers.yaml'),
          runCommand: (cmd, args) => {
            if (args[0] === 'repo') return { stdout: 'acme/widgets', exitCode: 0 };
            if (args[0] === 'api') {
              return {
                stdout: JSON.stringify({
                  required_pull_request_reviews: { required_approving_review_count: 1 },
                  required_status_checks: { contexts: ['ai-sdlc/attestation'] },
                }),
                exitCode: 0,
              };
            }
            return { stdout: '', exitCode: 1 };
          },
        }),
      ),
    );
    expect(result.severity).toBe('fail');
    expect(result.title).toContain('ai-sdlc/attestation');
  });

  it('fails with the client-side-only finding when the protection API returns 403 (AISDLC-748)', () => {
    const result = checkAttestationGovernanceCheck(
      makeCtx(
        makeAdapters({
          exists: (p) => p.includes('trusted-reviewers.yaml'),
          runCommand: (cmd, args) => {
            if (args[0] === 'repo') return { stdout: 'acme/widgets', exitCode: 0 };
            if (args[0] === 'api') {
              return {
                stdout: 'HTTP 403: Upgrade to GitHub Pro or make this repository public',
                exitCode: 1,
              };
            }
            return { stdout: '', exitCode: 1 };
          },
        }),
      ),
    );
    expect(result.severity).toBe('fail');
    expect(result.title).toBe(
      'enforcement: client-side only; the server cannot block a manual merge',
    );
  });

  it('detects the 403 from stderr alone (AISDLC-748)', () => {
    const result = checkAttestationGovernanceCheck(
      makeCtx(
        makeAdapters({
          exists: (p) => p.includes('trusted-reviewers.yaml'),
          runCommand: (cmd, args) => {
            if (args[0] === 'repo') return { stdout: 'acme/widgets', exitCode: 0 };
            if (args[0] === 'api') {
              return { stdout: '', stderr: 'gh: Upgrade to GitHub Pro (HTTP 403)', exitCode: 1 };
            }
            return { stdout: '', exitCode: 1 };
          },
        }),
      ),
    );
    expect(result.title).toBe(
      'enforcement: client-side only; the server cannot block a manual merge',
    );
  });

  it.each(['gh: Not Found (HTTP 404)', 'gh: Internal Server Error (HTTP 500)', 'Forbidden word'])(
    'does not treat a non-403 failure (%s) as the client-side fallback (AISDLC-748)',
    (msg) => {
      const result = checkAttestationGovernanceCheck(
        makeCtx(
          makeAdapters({
            exists: (p) => p.includes('trusted-reviewers.yaml'),
            runCommand: (cmd, args) => {
              if (args[0] === 'repo') return { stdout: 'acme/widgets', exitCode: 0 };
              if (args[0] === 'api') return { stdout: '', stderr: msg, exitCode: 1 };
              return { stdout: '', exitCode: 1 };
            },
          }),
        ),
      );
      expect(result.title).not.toContain('client-side only');
    },
  );

  it('passes on the server-side path (200 with approving review + pr-ready) (AISDLC-748)', () => {
    const result = checkAttestationGovernanceCheck(
      makeCtx(
        makeAdapters({
          exists: (p) => p.includes('trusted-reviewers.yaml'),
          runCommand: (cmd, args) => {
            if (args[0] === 'repo') return { stdout: 'acme/widgets', exitCode: 0 };
            return {
              stdout: JSON.stringify({
                required_pull_request_reviews: { required_approving_review_count: 1 },
                required_status_checks: { contexts: ['ai-sdlc/pr-ready'] },
              }),
              exitCode: 0,
            };
          },
        }),
      ),
    );
    expect(result.severity).toBe('pass');
  });
});

// ── checkMarketplaceCatalogDrift (check 11) ───────────────────────────

describe('checkMarketplaceCatalogDrift', () => {
  it('passes with no catalog cache file present', () => {
    const result = checkMarketplaceCatalogDrift(makeCtx(makeAdapters()));
    expect(result.severity).toBe('pass');
  });

  it('warns when the catalog cache cannot be correlated with a resolvable source version', () => {
    const homeDir = join(tmpDir, 'home');
    mkdirSync(join(homeDir, '.claude', 'plugins'), { recursive: true });
    writeFileSync(
      join(homeDir, '.claude', 'plugins', 'plugin-catalog-cache.json'),
      JSON.stringify({ plugins: [{ name: 'ai-sdlc', version: '0.16.1' }] }),
    );
    const result = checkMarketplaceCatalogDrift(makeCtx(makeAdapters({ homeDir: () => homeDir })));
    expect(result.severity).toBe('warn');
  });

  it('fails when the catalog cache lags the source-of-truth version', () => {
    const homeDir = join(tmpDir, 'home');
    mkdirSync(join(homeDir, '.claude', 'plugins'), { recursive: true });
    writeFileSync(
      join(homeDir, '.claude', 'plugins', 'plugin-catalog-cache.json'),
      JSON.stringify({ plugins: [{ name: 'ai-sdlc', version: '0.16.1' }] }),
    );
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { withHooksScript: true });

    const result = checkMarketplaceCatalogDrift(
      makeCtx(
        makeAdapters({
          homeDir: () => homeDir,
          runCommand: () => ({
            stdout: 'ai-sdlc plugin\n- Installed: v0.16.1\n- Latest: v0.17.0\n- Status: ⚠ stale\n',
            exitCode: 0,
          }),
        }),
      ),
    );
    expect(result.severity).toBe('fail');
    expect(result.anonymizableEvidence).toEqual({
      catalogVersion: '0.16.1',
      sourceLatest: '0.17.0',
    });
  });

  it('passes when the catalog cache matches the source-of-truth version', () => {
    const homeDir = join(tmpDir, 'home');
    mkdirSync(join(homeDir, '.claude', 'plugins'), { recursive: true });
    writeFileSync(
      join(homeDir, '.claude', 'plugins', 'plugin-catalog-cache.json'),
      JSON.stringify({ plugins: [{ name: 'ai-sdlc', version: '0.17.0' }] }),
    );
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { withHooksScript: true });

    const result = checkMarketplaceCatalogDrift(
      makeCtx(
        makeAdapters({
          homeDir: () => homeDir,
          runCommand: () => ({
            stdout:
              'ai-sdlc plugin\n- Installed: v0.17.0\n- Latest: v0.17.0\n- Status: ✓ up to date\n',
            exitCode: 0,
          }),
        }),
      ),
    );
    expect(result.severity).toBe('pass');
  });
});

// ── checkNpmDistTagReachability (check 12) ────────────────────────────

describe('checkNpmDistTagReachability', () => {
  it('warns when no plugin is installed', () => {
    const results = checkNpmDistTagReachability(makeCtx(makeAdapters()));
    expect(results[0].severity).toBe('warn');
  });

  it('passes when npm view resolves the pin', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^1.0.0' } });
    const results = checkNpmDistTagReachability(
      makeCtx(makeAdapters({ runCommand: () => ({ stdout: '1.2.0\n', exitCode: 0 }) })),
    );
    expect(results).toHaveLength(1);
    expect(results[0].severity).toBe('pass');
    expect(results[0].anonymizableEvidence).toMatchObject({ resolved: '1.2.0' });
  });

  it('fails per-pin when the registry replies the version does not exist (E404)', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^99.0.0' } });
    const results = checkNpmDistTagReachability(
      makeCtx(
        makeAdapters({
          runCommand: () => ({
            stdout: '',
            exitCode: 1,
            stderr: 'npm error code E404\nnpm error 404 Not Found',
          }),
        }),
      ),
    );
    expect(results[0].severity).toBe('fail');
    expect(results[0].id).toBe('npm-dist-tag:@ai-sdlc/orchestrator');
  });

  it('fails per-pin when npm exits 0 but resolves no version (empty range match)', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^99.0.0' } });
    const results = checkNpmDistTagReachability(
      makeCtx(makeAdapters({ runCommand: () => ({ stdout: '', exitCode: 0, stderr: '' }) })),
    );
    expect(results[0].severity).toBe('fail');
  });

  it('warns (fail-open), not fails, when the npm registry is unreachable (offline/DNS/timeout)', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^0.20.0' } });
    const results = checkNpmDistTagReachability(
      makeCtx(
        makeAdapters({
          runCommand: () => ({
            stdout: '',
            exitCode: 1,
            stderr:
              'npm error code ENOTFOUND\nnpm error network request to https://registry.npmjs.org failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org',
          }),
        }),
      ),
    );
    expect(results[0].severity).toBe('warn');
    expect(results[0].id).toBe('npm-dist-tag:@ai-sdlc/orchestrator');
  });

  it('passes "--" to npm view so a name/pin starting with "-" is not parsed as a flag', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, { rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^1.0.0' } });
    let capturedArgs: string[] = [];
    checkNpmDistTagReachability(
      makeCtx(
        makeAdapters({
          runCommand: (_cmd, args) => {
            capturedArgs = args;
            return { stdout: '1.2.0\n', exitCode: 0, stderr: '' };
          },
        }),
      ),
    );
    expect(capturedArgs).toContain('--');
    expect(capturedArgs.indexOf('--')).toBeLessThan(
      capturedArgs.indexOf('@ai-sdlc/orchestrator@^1.0.0'),
    );
  });

  it('reports pass with no pins to check', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir);
    const results = checkNpmDistTagReachability(makeCtx(makeAdapters()));
    expect(results).toHaveLength(1);
    expect(results[0].severity).toBe('pass');
  });
});

// ── checkUsageIngest ────────────────────────────────────────────────────

describe('checkUsageIngest', () => {
  function writeState(capabilities: Record<string, unknown>, base?: string): void {
    const dir = join(base ?? join(tmpDir, 'usage'), '_capabilities');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ version: 1, capabilities }));
  }

  const usageAdapters = (): DoctorCheckAdapters =>
    makeAdapters({ env: { AI_SDLC_USAGE_DIR: join(tmpDir, 'usage') } });

  it('ignores a state.json committed under the repository', () => {
    writeState(
      { 'usage.ingest': { lastOutcome: 'degraded', lastDegradedReason: 'committed copy' } },
      join(tmpDir, '.ai-sdlc', 'artifacts'),
    );
    writeState({ 'usage.ingest': { lastOutcome: 'live', lastLiveAt: '2026-09-30T12:00:00.000Z' } });
    const r = checkUsageIngest(makeCtx(usageAdapters()));
    expect(r.severity).toBe('pass');
    expect(r.title).toContain('2026-09-30T12:00:00.000Z');
    expect(r.title).not.toContain('committed copy');
  });

  it('passes with a hint when ingest has never run', () => {
    const r = checkUsageIngest(makeCtx(usageAdapters()));
    expect(r.severity).toBe('pass');
    expect(r.title).toMatch(/has not run yet/);
  });

  it('shows the time of the last successful ingest', () => {
    writeState({ 'usage.ingest': { lastOutcome: 'live', lastLiveAt: '2026-09-30T10:00:00.000Z' } });
    const r = checkUsageIngest(makeCtx(usageAdapters()));
    expect(r.severity).toBe('pass');
    expect(r.title).toContain('last successful ingest 2026-09-30T10:00:00.000Z');
  });

  it('warns with the reason when the last ingest degraded', () => {
    writeState({
      'usage.ingest': {
        lastOutcome: 'degraded',
        lastLiveAt: '2026-09-29T10:00:00.000Z',
        lastDegradedReason: 'ledger locked',
      },
    });
    const r = checkUsageIngest(makeCtx(usageAdapters()));
    expect(r.severity).toBe('warn');
    expect(r.title).toContain('ledger locked');
    expect(r.title).toContain('2026-09-29T10:00:00.000Z');
  });

  it('warns without a time when degraded and never live', () => {
    writeState({ 'usage.ingest': { lastOutcome: 'degraded' } });
    const r = checkUsageIngest(makeCtx(usageAdapters()));
    expect(r.severity).toBe('warn');
    expect(r.title).toContain('no successful ingest recorded');
  });

  it('reads the machine-level usage directory when the project has no state', () => {
    writeState(
      { 'usage.ingest': { lastOutcome: 'live', lastLiveAt: '2026-09-30T11:00:00.000Z' } },
      join(tmpDir, 'usage'),
    );
    const r = checkUsageIngest(
      makeCtx(makeAdapters({ env: { AI_SDLC_USAGE_DIR: join(tmpDir, 'usage') } })),
    );
    expect(r.title).toContain('2026-09-30T11:00:00.000Z');
  });

  it('honours ARTIFACTS_DIR and tolerates a corrupt state file', () => {
    const dir = join(tmpDir, 'elsewhere', '_capabilities');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'state.json'), '{not json');
    const r = checkUsageIngest(
      makeCtx(makeAdapters({ env: { ARTIFACTS_DIR: join(tmpDir, 'elsewhere') } })),
    );
    expect(r.severity).toBe('pass');
    expect(r.title).toMatch(/has not run yet/);
  });

  it('is registered in the check registry', () => {
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('usage-ingest');
  });
});

// ── Judgment layer ─────────────────────────────────────────────────────

const hasControl = (t: string): boolean =>
  [...t].some((ch) => {
    const c = ch.codePointAt(0) ?? 0;
    return c <= 0x1f || (c >= 0x7f && c <= 0x9f);
  });

describe('checkJudgmentLayer', () => {
  const ENFORCED = 'doctor.test-enforced';
  beforeAll(() => {
    registerJudgmentDefinition({
      id: ENFORCED,
      version: 1,
      egressClass: 'work-item-text',
      direction: 'tighten-only',
      riskClass: 'seam',
      fallback: 'pending',
      buildState: () => 'x',
      questions: () => ({}),
      compose: () => ({ kind: 'abstain', reason: 'n/a' }),
    } as JudgmentDefinition<unknown, unknown>);
  });

  const config = (spec: string) =>
    `apiVersion: ai-sdlc.io/v1alpha1\nkind: JudgmentConfig\nmetadata:\n  name: t\nspec:\n${spec}`;
  const ctxWith = (yaml: string | null, env: NodeJS.ProcessEnv = {}) => {
    if (yaml !== null) {
      mkdirSync(join(tmpDir, '.ai-sdlc'), { recursive: true });
      writeFileSync(join(tmpDir, '.ai-sdlc', 'judgment-config.yaml'), yaml);
    }
    return makeCtx(makeAdapters({ env }));
  };
  const ids = (rs: ReturnType<typeof checkJudgmentLayer>) => rs.map((r) => r.id);

  it('reports the layer as disabled (informational) with no config', () => {
    const rs = checkJudgmentLayer(ctxWith(null));
    expect(rs).toHaveLength(1);
    expect(rs[0].severity).toBe('pass');
    expect(rs[0].title).toMatch(/disabled/);
  });

  it('names a rejected providerOptions key; valid options report none (AISDLC-633.3)', () => {
    const bad = checkJudgmentLayer(
      ctxWith(
        config(
          '  provider: openai-compatible\n  model: m\n  providerOptions:\n    openai-compatible:\n      baseUrl: http://localhost:1/v1\n      BOGUSKEY: 1\n',
        ),
      ),
    );
    expect(ids(bad)).toEqual(['judgment-provider-options']);
    expect(bad[0].severity).toBe('warn');
    expect(bad[0].title).toContain('BOGUSKEY');
    const good = checkJudgmentLayer(
      ctxWith(
        config(
          '  provider: openai-compatible\n  model: m\n  providerOptions:\n    openai-compatible:\n      baseUrl: http://localhost:1/v1\n',
        ),
      ),
    );
    expect(ids(good)).toEqual(['judgment-layer', 'judgment-provider-openai-compatible']);
    const info = good.find((r) => r.id === 'judgment-provider-openai-compatible')!;
    expect(info.title).toContain('localhost:1');
    expect(info.title).toContain('loopback: yes');
    expect(info.title).toContain('capped at shadow');
  });

  it('never prints the API key value for openai-compatible', () => {
    const rs = checkJudgmentLayer(
      ctxWith(
        config(
          '  provider: openai-compatible\n  model: m\n  providerOptions:\n    openai-compatible:\n      baseUrl: https://gw.example.com/v1\n      apiKeyEnv: MY_GW_KEY\n',
        ),
        { MY_GW_KEY: 'sk-SECRET-VALUE' },
      ),
    );
    const info = rs.find((r) => r.id === 'judgment-provider-openai-compatible')!;
    expect(info.title).toContain('gw.example.com');
    expect(info.title).toContain('loopback: no');
    expect(JSON.stringify(rs)).not.toContain('sk-SECRET-VALUE');
  });

  it('warns when the provider is not built in', () => {
    const rs = checkJudgmentLayer(ctxWith(config('  provider: mystery\n')));
    expect(rs[0].severity).toBe('warn');
    expect(rs[0].title).toMatch(/not built in/);
  });

  it('warns when the provider key is missing', () => {
    const rs = checkJudgmentLayer(ctxWith(config('  provider: jev\n  model: jev-1.13.0\n')));
    expect(ids(rs)).toContain('judgment-provider-key');
    expect(rs.find((r) => r.id === 'judgment-provider-key')!.severity).toBe('warn');
  });

  it('does not warn when the jev key is in the repo-root .env, and never prints it (AISDLC-1442)', () => {
    writeFileSync(join(tmpDir, '.env'), 'TYPESAFE_API_KEY=doctor-envfile-secret\n');
    const rs = checkJudgmentLayer(ctxWith(config('  provider: jev\n  model: jev-1.13.0\n')));
    expect(ids(rs)).not.toContain('judgment-provider-key');
    expect(JSON.stringify(rs)).not.toContain('doctor-envfile-secret');
  });

  it('warns when the model is not pinned while a judgment is enforce', () => {
    const yaml = config(
      `  provider: jev\n  model: jev-latest\n  judgments:\n    ${ENFORCED}:\n      mode: enforce\n`,
    );
    const rs = checkJudgmentLayer(ctxWith(yaml, { TYPESAFE_API_KEY: 'k' }));
    expect(ids(rs)).toContain('judgment-model-pin');
    expect(ids(rs)).not.toContain('judgment-provider-key');
    const unpinned = checkJudgmentLayer(
      ctxWith(config(`  provider: jev\n  defaults:\n    mode: enforce\n`), {
        TYPESAFE_API_KEY: 'k',
      }),
    );
    expect(unpinned.find((r) => r.id === 'judgment-model-pin')!.title).toMatch(/not pinned/);
  });

  it('reports an enforce judgment the runtime would downgrade, with the reason', () => {
    const yaml = config(
      `  provider: jev\n  model: jev-1.13.0\n  judgments:\n    ${ENFORCED}:\n      mode: enforce\n    unknown.one:\n      mode: enforce\n`,
    );
    const rs = checkJudgmentLayer(ctxWith(yaml, { TYPESAFE_API_KEY: 'k' }));
    const titles = rs.filter((r) => r.id === 'judgment-enforce-downgrade').map((r) => r.title);
    expect(titles.some((t) => t.includes(ENFORCED) && t.includes('no-thresholds'))).toBe(true);
    expect(titles.some((t) => t.includes('unknown.one') && t.includes('unknown-judgment'))).toBe(
      true,
    );
  });

  it('passes for an enabled, healthy shadow configuration', () => {
    const rs = checkJudgmentLayer(
      ctxWith(config('  provider: jev\n  model: jev-1.13.0\n'), { TYPESAFE_API_KEY: 'k' }),
    );
    expect(rs).toHaveLength(1);
    expect(rs[0].severity).toBe('pass');
    expect(rs[0].title).toMatch(/enabled/);
  });

  it('strips control characters from config-derived text in titles', () => {
    const yaml = config(
      `  provider: "jev"\n  model: "jev-1.13.0"\n  judgments:\n    "ev\\e[31mil.one":\n      mode: enforce\n`,
    );
    const rs = checkJudgmentLayer(ctxWith(yaml, { TYPESAFE_API_KEY: 'k' }));
    const t = rs.find((r) => r.id === 'judgment-enforce-downgrade')!.title;
    expect(t).toContain('evil.one'.replace('evil', 'ev[31mil'));
    expect(hasControl(t)).toBe(false);
    const unknown = checkJudgmentLayer(ctxWith(config('  provider: "my\\e[1mstery"\n')));
    expect(hasControl(unknown[0].title)).toBe(false);
  });

  it('honours AI_SDLC_JUDGMENT=off and is registered', () => {
    const rs = checkJudgmentLayer(
      ctxWith(config('  provider: jev\n'), { AI_SDLC_JUDGMENT: 'off' }),
    );
    expect(rs[0].title).toMatch(/disabled/);
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('judgment-layer');
  });
});

// ── checkRuntimeGitignore ───────────────────────────────────────────────

describe('checkRuntimeGitignore', () => {
  // exit 128 = git could not answer, so these cases exercise the text fallback
  const noGit = () => makeAdapters({ runCommand: () => ({ stdout: '', exitCode: 128 }) });
  const gitSays = (exitCode: number) =>
    makeAdapters({ runCommand: () => ({ stdout: '', exitCode }) });

  const ALL = RUNTIME_GITIGNORE_PATHS.join('\n') + '\n';
  const OLD_BLOCK =
    '# ai-sdlc:runtime-gitignore\n.ai-sdlc/state.db\n.ai-sdlc/state/\n.ai-sdlc/audit.jsonl\n.ai-sdlc/artifacts/\n.ai-sdlc/subagent-sessions/\n';

  it('fails on the old five-entry block and names each missing entry', () => {
    writeFileSync(join(tmpDir, '.gitignore'), OLD_BLOCK);
    const r = checkRuntimeGitignore(makeCtx(noGit()));
    expect(r.severity).toBe('fail');
    for (const entry of RUNTIME_GITIGNORE_PATHS.slice(5)) expect(r.title).toContain(entry);
    expect(r.title).toContain('.ai-sdlc/dispatch/');
    expect(r.title).toContain('.ai-sdlc/transcripts/');
    expect(r.title).not.toContain('.ai-sdlc/state.db,');
    expect(r.anonymizableEvidence).toEqual({ gitignorePresent: true, missingCount: 18 });
  });

  it('fails without the artifacts/_dor and artifacts/_capabilities entries, passes once fix adds them (AISDLC-1366)', () => {
    const withoutArtifacts = ALL.replace('artifacts/_dor/\n', '').replace(
      'artifacts/_capabilities/\n',
      '',
    );
    writeFileSync(join(tmpDir, '.gitignore'), `# ai-sdlc:runtime-gitignore\n${withoutArtifacts}`);
    const ctx = makeCtx(noGit());
    const r = checkRuntimeGitignore(ctx);
    expect(r.severity).toBe('fail');
    expect(r.title).toContain('artifacts/_dor/');
    expect(r.title).toContain('artifacts/_capabilities/');
    expect(fixRuntimeGitignore(ctx).applied).toBe(true);
    expect(checkRuntimeGitignore(ctx).severity).toBe('pass');
  });

  it('fails without .ai-sdlc/knowledge-protected/ (AISDLC-1407)', () => {
    expect(RUNTIME_GITIGNORE_PATHS).toContain('.ai-sdlc/knowledge-protected/');
    writeFileSync(
      join(tmpDir, '.gitignore'),
      `# ai-sdlc:runtime-gitignore\n${ALL.replace('.ai-sdlc/knowledge-protected/\n', '')}`,
    );
    const r = checkRuntimeGitignore(makeCtx(noGit()));
    expect(r.severity).toBe('fail');
    expect(r.title).toContain('.ai-sdlc/knowledge-protected/');
  });

  it('fails when there is no .gitignore at all', () => {
    const r = checkRuntimeGitignore(makeCtx(noGit()));
    expect(r.severity).toBe('fail');
    expect(r.title).toMatch(/no \.gitignore found/);
    expect(r.anonymizableEvidence).toMatchObject({ gitignorePresent: false });
  });

  it('passes when every entry is written', () => {
    writeFileSync(join(tmpDir, '.gitignore'), `# ai-sdlc:runtime-gitignore\n${ALL}`);
    const r = checkRuntimeGitignore(makeCtx(noGit()));
    expect(r.severity).toBe('pass');
    expect(r.remediation).toBeUndefined();
  });

  it.each([
    '.ai-sdlc/*\n.active-task\n.worktrees/\nartifacts/',
    '.ai-sdlc/\n.active-task\n.worktrees/\nartifacts/',
  ])('passes when broader lines cover every entry (%j)', (text) => {
    writeFileSync(join(tmpDir, '.gitignore'), `${text}\n`);
    expect(checkRuntimeGitignore(makeCtx(noGit())).severity).toBe('pass');
  });

  it('does not count a comment as covering an entry', () => {
    writeFileSync(join(tmpDir, '.gitignore'), `# ${ALL.split('\n').join('\n# ')}\n`);
    expect(checkRuntimeGitignore(makeCtx(noGit())).severity).toBe('fail');
  });

  it('asks git about every entry and trusts a yes over the text', () => {
    writeFileSync(join(tmpDir, '.gitignore'), 'node_modules/\n');
    const calls: string[][] = [];
    const adapters = makeAdapters({
      runCommand: (cmd, args) => {
        calls.push([cmd, ...args]);
        return { stdout: '', exitCode: 0 };
      },
    });
    expect(checkRuntimeGitignore(makeCtx(adapters)).severity).toBe('pass');
    expect(calls).toHaveLength(RUNTIME_GITIGNORE_PATHS.length);
    expect(calls[0].slice(0, 3)).toEqual(['git', '-C', tmpDir]);
    expect(calls[0]).toContain('check-ignore');
  });

  it('trusts git saying not ignored over text that looks covered', () => {
    writeFileSync(join(tmpDir, '.gitignore'), ALL);
    expect(checkRuntimeGitignore(makeCtx(gitSays(1))).severity).toBe('fail');
  });

  it.each([128, SPAWN_FAILED_EXIT_CODE])(
    'falls back to the text when git cannot answer (exit %i)',
    (code) => {
      writeFileSync(join(tmpDir, '.gitignore'), ALL);
      expect(checkRuntimeGitignore(makeCtx(gitSays(code))).severity).toBe('pass');
      writeFileSync(join(tmpDir, '.gitignore'), 'dist/\n');
      expect(checkRuntimeGitignore(makeCtx(gitSays(code))).severity).toBe('fail');
    },
  );

  it('fix adds the missing entries under the same sentinel block, then passes, and a second fix changes nothing', () => {
    writeFileSync(join(tmpDir, '.gitignore'), `node_modules/\n\n${OLD_BLOCK}`);
    const ctx = makeCtx(noGit());
    const first = fixRuntimeGitignore(ctx);
    expect(first.applied).toBe(true);
    const after = readFileSync(join(tmpDir, '.gitignore'), 'utf-8');
    expect(after.split('# ai-sdlc:runtime-gitignore').length).toBe(2);
    expect(after).toContain('.ai-sdlc/dispatch/');
    expect(checkRuntimeGitignore(ctx).severity).toBe('pass');
    const second = fixRuntimeGitignore(ctx);
    expect(second.applied).toBe(false);
    expect(readFileSync(join(tmpDir, '.gitignore'), 'utf-8')).toBe(after);
  });

  it('fix creates a sentinel block when there is none, and from no .gitignore', () => {
    const ctx = makeCtx(noGit());
    expect(fixRuntimeGitignore(ctx).applied).toBe(true);
    expect(readFileSync(join(tmpDir, '.gitignore'), 'utf-8')).toBe(
      `# ai-sdlc:runtime-gitignore\n${ALL}`,
    );
    writeFileSync(join(tmpDir, '.gitignore'), 'dist/\n');
    expect(fixRuntimeGitignore(ctx).applied).toBe(true);
    expect(readFileSync(join(tmpDir, '.gitignore'), 'utf-8')).toBe(
      `dist/\n# ai-sdlc:runtime-gitignore\n${ALL}`,
    );
    expect(checkRuntimeGitignore(ctx).severity).toBe('pass');
  });

  it('with the production adapter and no git binary on PATH, falls back to the text (no exit status at all)', () => {
    const savedPath = process.env.PATH;
    process.env.PATH = join(tmpDir, 'empty-bin');
    try {
      const adapters = makeAdapters({ runCommand: buildProductionDoctorAdapters().runCommand });
      expect(adapters.runCommand('git', ['--version']).exitCode).toBe(SPAWN_FAILED_EXIT_CODE);
      writeFileSync(join(tmpDir, '.gitignore'), ALL);
      expect(checkRuntimeGitignore(makeCtx(adapters)).severity).toBe('pass');
      writeFileSync(join(tmpDir, '.gitignore'), 'dist/\n');
      expect(checkRuntimeGitignore(makeCtx(adapters)).severity).toBe('fail');
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it.skipIf(spawnSync('git', ['--version']).status !== 0)(
    'the production adapter runs git without GIT_DIR / GIT_WORK_TREE from the surrounding environment',
    () => {
      const saved = { dir: process.env.GIT_DIR, tree: process.env.GIT_WORK_TREE };
      const gitEnv = cleanGitEnv();
      const init = spawnSync('git', ['-c', 'init.templateDir=', 'init', '-q', tmpDir], {
        env: gitEnv,
      });
      expect(init.status).toBe(0);
      process.env.GIT_DIR = join(tmpDir, 'not-a-git-dir');
      process.env.GIT_WORK_TREE = join(tmpDir, 'not-a-work-tree');
      try {
        const r = buildProductionDoctorAdapters().runCommand('git', [
          '-C',
          tmpDir,
          'rev-parse',
          '--git-dir',
        ]);
        expect(r.exitCode).toBe(0);
      } finally {
        for (const [key, value] of [
          ['GIT_DIR', saved.dir],
          ['GIT_WORK_TREE', saved.tree],
        ] as const) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    },
  );

  it('is registered in the check registry', () => {
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('runtime-gitignore');
  });
});

// ── checkForcePushPolicy / readForcePushPolicy (AISDLC-710) ──────────────

describe('readForcePushPolicy', () => {
  const gov = (line: string) => `spec:\n  governance:\n    ${line}\n  role: x\n`;

  it('unset (no file, no governance block, no key) is the leaseOnOwnBranch default', () => {
    expect(readForcePushPolicy(null)).toEqual({ mode: 'leaseOnOwnBranch', source: 'default' });
    expect(readForcePushPolicy('spec:\n  role: x\n').source).toBe('default');
    expect(readForcePushPolicy(gov('allowMerge: never')).source).toBe('default');
  });

  it('an explicit value always wins over the default', () => {
    expect(readForcePushPolicy(gov('allowForcePush: never'))).toEqual({
      mode: 'never',
      source: 'explicit',
      raw: 'never',
    });
    expect(readForcePushPolicy(gov('allowForcePush: false')).mode).toBe('never');
    expect(readForcePushPolicy(gov('allowForcePush: "never" # opt out')).mode).toBe('never');
    expect(readForcePushPolicy(gov('allowForcePush: leaseOnOwnBranch')).source).toBe('explicit');
    expect(readForcePushPolicy(gov('allowForcePush: true')).mode).toBe('leaseOnOwnBranch');
  });

  it('a present but malformed or empty value fails closed to never', () => {
    for (const v of ['yes', 'always', 'LeaseOnOwnBranch', '']) {
      const r = readForcePushPolicy(gov(`allowForcePush: ${v}`));
      expect(r.mode, v).toBe('never');
      expect(r.source, v).toBe('malformed');
    }
  });

  it('a governance key with an unparseable inline value is malformed (never), not the default', () => {
    for (const head of ['governance: {allowForcePush: never}', 'governance: *anchor']) {
      const r = readForcePushPolicy(`spec:\n  ${head}\n    allowForcePush: leaseOnOwnBranch\n`);
      expect(r.mode, head).toBe('never');
      expect(r.source, head).toBe('malformed');
    }
    expect(
      readForcePushPolicy('spec:\n  governance:   # note\n    allowForcePush: never\n'),
    ).toEqual({
      mode: 'never',
      source: 'explicit',
      raw: 'never',
    });
  });

  it('ignores an allowForcePush key outside the governance block', () => {
    expect(
      readForcePushPolicy(
        'spec:\n  governance:\n    allowMerge: never\nother:\n  allowForcePush: never\n',
      ).source,
    ).toBe('default');
  });
});

describe('checkForcePushPolicy', () => {
  const writeRole = (body: string) => {
    mkdirSync(join(tmpDir, '.ai-sdlc'), { recursive: true });
    writeFileSync(join(tmpDir, '.ai-sdlc', 'agent-role.yaml'), body);
  };

  it('reports the default and its origin when the repo sets nothing', () => {
    writeRole('spec:\n  role: x\n');
    const r = checkForcePushPolicy(makeCtx(makeAdapters()));
    expect(r.id).toBe('force-push-policy');
    expect(r.severity).toBe('pass');
    expect(r.title).toContain('leaseOnOwnBranch');
    expect(r.title).toContain('default');
    expect(r.anonymizableEvidence).toEqual({ effective: 'leaseOnOwnBranch', source: 'default' });
  });

  it('reports the default when there is no agent-role.yaml', () => {
    const r = checkForcePushPolicy(makeCtx(makeAdapters()));
    expect(r.severity).toBe('pass');
    expect(r.title).toContain('no .ai-sdlc/agent-role.yaml found');
  });

  it('reports an explicit never as set in agent-role.yaml and says how to drop the prompt', () => {
    writeRole('spec:\n  governance:\n    allowForcePush: never\n');
    const r = checkForcePushPolicy(makeCtx(makeAdapters()));
    expect(r.severity).toBe('pass');
    expect(r.title).toContain('never');
    expect(r.title).toContain('set explicitly in .ai-sdlc/agent-role.yaml');
    expect(r.remediation).toContain('leaseOnOwnBranch');
  });

  it('warns on a malformed value and names the accepted ones', () => {
    writeRole('spec:\n  governance:\n    allowForcePush: sure\n');
    const r = checkForcePushPolicy(makeCtx(makeAdapters()));
    expect(r.severity).toBe('warn');
    expect(r.title).toContain('failing closed');
    expect(r.remediation).toContain('leaseOnOwnBranch');
  });

  it('is registered in the check registry', () => {
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('force-push-policy');
  });
});

// ── AISDLC-799: ci-queue ──────────────────────────────────────────────

describe('checkCiQueue (AISDLC-799)', () => {
  const NOW = new Date('2026-10-10T21:00:00Z');
  let restore: () => void;
  beforeEach(() => {
    restore = setClock(() => NOW);
  });
  afterEach(() => restore());

  const queued = (n: number, createdAt: string) =>
    JSON.stringify(Array.from({ length: n }, () => ({ createdAt })));
  const ctxWith = (stdout: string, exitCode = 0) =>
    makeCtx(makeAdapters({ runCommand: () => ({ stdout, exitCode }) }));

  it('answers without a finding below both thresholds', () => {
    expectAnswered(checkCiQueue(ctxWith(queued(40, '2026-10-10T20:50:00Z'))));
  });

  it('warns when more than 40 runs are queued', () => {
    const r = checkCiQueue(ctxWith(queued(41, '2026-10-10T20:59:00Z')));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: 'ci-queue', severity: 'warn' });
    expect(r[0].title).toContain('41 queued');
    expect(r[0].remediation).toContain('cli-ci.mjs sweep');
  });

  it('warns when the oldest queued run is older than 15 minutes', () => {
    const r = checkCiQueue(ctxWith(queued(1, '2026-10-10T20:40:00Z')));
    expect(r).toHaveLength(1);
    expect(r[0].title).toContain('oldest queued 20 min');
  });

  it('answers without a finding at exactly 15 minutes and when nothing is queued', () => {
    expectAnswered(checkCiQueue(ctxWith(queued(1, '2026-10-10T20:45:00Z'))));
    expectAnswered(checkCiQueue(ctxWith('[]')));
  });

  it('ignores entries without a parseable createdAt', () => {
    expectAnswered(checkCiQueue(ctxWith(JSON.stringify([{ createdAt: 5 }, {}]))));
  });

  it('answers without a finding when gh fails or returns unusable output', () => {
    expectAnswered(checkCiQueue(ctxWith('', 1)));
    expectAnswered(checkCiQueue(ctxWith('not json')));
    expectAnswered(checkCiQueue(ctxWith('{}')));
  });

  it('is registered and report-only', () => {
    const c = DOCTOR_CHECKS.find((x) => x.id === 'ci-queue');
    expect(c).toBeDefined();
    expect(c?.fix).toBeUndefined();
  });
});

describe('checkWorkflowDocument (RFC-0056 phase 2)', () => {
  function withWorkflowCli(): void {
    mkdirSync(join(tmpDir, 'pipeline-cli', 'bin'), { recursive: true });
    writeFileSync(join(tmpDir, 'pipeline-cli', 'bin', 'cli-workflow.mjs'), '');
  }
  function withDoc(): void {
    mkdirSync(join(tmpDir, '.ai-sdlc'), { recursive: true });
    writeFileSync(join(tmpDir, '.ai-sdlc', 'workflow.yaml'), 'x: 1\n');
  }
  const run = (stdout: string) =>
    checkWorkflowDocument(makeCtx(makeAdapters({ runCommand: () => ({ stdout, exitCode: 0 }) })));

  it('warns when the document is missing', () => {
    expect(checkWorkflowDocument(makeCtx(makeAdapters())).severity).toBe('warn');
  });

  it('warns when cli-workflow cannot be located', () => {
    withDoc();
    expect(checkWorkflowDocument(makeCtx(makeAdapters())).severity).toBe('warn');
  });

  it('passes on a valid report, fails naming the rule, warns on unreadable output', () => {
    withDoc();
    withWorkflowCli();
    expect(run(JSON.stringify({ state: 'valid', errors: [] })).severity).toBe('pass');
    const bad = run(
      JSON.stringify({ state: 'invalid', errors: ["when-identifier: edge a -> b: 'zz' x"] }),
    );
    expect(bad.severity).toBe('fail');
    expect(bad.title).toContain('when-identifier');
    expect(run('nope').severity).toBe('warn');
  });
});

describe('checkKnowledgeBackend (AISDLC-1433)', () => {
  function withBackend(yaml: string): void {
    mkdirSync(join(tmpDir, '.ai-sdlc'), { recursive: true });
    writeFileSync(join(tmpDir, '.ai-sdlc', 'context.yaml'), yaml);
  }
  function withContextCli(): void {
    mkdirSync(join(tmpDir, 'pipeline-cli', 'bin'), { recursive: true });
    writeFileSync(join(tmpDir, 'pipeline-cli', 'bin', 'cli-context.mjs'), '');
  }
  const report = (over: Record<string, unknown>) =>
    JSON.stringify({
      backend: 'remote',
      resolved: true,
      opened: true,
      error: null,
      localPaths: [{ path: '.kb-cache', inRepo: true, ignored: true }],
      ...over,
    });
  const run = (stdout: string) => {
    const calls: string[][] = [];
    const results = checkKnowledgeBackend(
      makeCtx(
        makeAdapters({
          runCommand: (_cmd, args) => {
            calls.push(args);
            return { stdout, exitCode: 0 };
          },
        }),
      ),
    );
    return { results, calls };
  };

  it('passes the files backend (default, explicit, unreadable config) without running cli-context', () => {
    const none = run('');
    expect(none.results.map((r) => r.severity)).toEqual(['pass']);
    expect(none.calls).toEqual([]);
    withBackend('knowledge:\n  backend: files\n');
    expect(run('').results[0].severity).toBe('pass');
    withBackend('knowledge: [unclosed\n');
    expect(run('').results[0].severity).toBe('pass');
  });

  it('warns when the files backend retrieval index is behind or missing', () => {
    withContextCli();
    for (const index of ['behind', 'missing']) {
      const r = run(JSON.stringify({ ok: true, supported: false, index }));
      expect(r.results[0].severity).toBe('warn');
      expect(r.results[0].title).toContain(`index is ${index}`);
      expect(r.calls[0]).toContain('status');
    }
    expect(run(JSON.stringify({ index: 'current' })).results[0].severity).toBe('pass');
    expect(run('nope').results[0].severity).toBe('pass');
  });

  it('warns when cli-context cannot be located or prints no report', () => {
    withBackend('knowledge:\n  backend: remote\n');
    expect(run('').results[0].severity).toBe('warn');
    withContextCli();
    const r = run('nope');
    expect(r.results[0].severity).toBe('warn');
    expect(r.calls[0]).toContain('check-backend');
  });

  it('fails an unresolved module, a factory that does not open, and a localPaths error', () => {
    withBackend('knowledge:\n  backend: remote\n');
    withContextCli();
    const unresolved = run(report({ resolved: false, opened: false, error: 'not registered' }));
    expect(unresolved.results[0].severity).toBe('fail');
    expect(unresolved.results[0].title).toContain('does not resolve: not registered');
    const closed = run(report({ opened: false, error: 'bad endpoint' }));
    expect(closed.results[0].severity).toBe('fail');
    expect(closed.results[0].title).toContain('factory does not open: bad endpoint');
    const threw = run(report({ error: 'localPaths() threw' }));
    expect(threw.results[0].severity).toBe('fail');
  });

  it('fails each declared path that is not git-ignored; ignores paths outside the repo', () => {
    withBackend('knowledge:\n  backend: remote\n');
    withContextCli();
    const { results } = run(
      report({
        localPaths: [
          { path: '.kb-cache', inRepo: true, ignored: false },
          { path: '.kb-replica', inRepo: true, ignored: false },
          { path: '../outside', inRepo: false, ignored: false },
        ],
      }),
    );
    expect(results.map((r) => r.severity)).toEqual(['fail', 'fail']);
    expect(results[0].title).toContain('.kb-cache is not git-ignored');
  });

  it('warns when a non-files backend declares zero paths and passes when all are ignored', () => {
    withBackend('knowledge:\n  backend: remote\n');
    withContextCli();
    expect(run(report({ localPaths: [] })).results[0].severity).toBe('warn');
    const ok = run(report({}));
    expect(ok.results.map((r) => r.severity)).toEqual(['pass']);
  });
});

// ── Registry + runner + summary + render ──────────────────────────────

describe('DOCTOR_CHECKS registry', () => {
  it('has unique, non-empty ids', () => {
    const ids = DOCTOR_CHECKS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id.length).toBeGreaterThan(0);
  });

  it('covers checks 1, 2, 3, 7, 11, 12 from the AISDLC-578 seed catalog plus the AISDLC-586 ambiguity check', () => {
    const ids = DOCTOR_CHECKS.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'plugin-version',
        'runtime-deps-pins',
        'manifests-agree',
        'plugin-install-ambiguity',
        'attestation-governance',
        'marketplace-catalog-drift',
        'npm-dist-tag-reachability',
      ]),
    );
  });
});

/** A check that has nothing to report still answers, and never fails. */
function expectAnswered(results: DoctorCheckResult[]): void {
  expect(results.length).toBeGreaterThan(0);
  expect(results.some((r) => r.severity === 'fail')).toBe(false);
}

describe('runDoctorChecks + summarizeDoctorResults', () => {
  it('a known-good project (no plugin dir, no attestation artifacts, clean gh) reports zero fails', () => {
    const results = runDoctorChecks(
      makeCtx(
        makeAdapters({
          runCommand: (_cmd, args) => ({
            stdout: '',
            exitCode:
              (args.includes('check-ignore') && args.includes('-q')) || args[0] === 'auth' ? 0 : 1,
          }),
        }),
      ),
    );
    const summary = summarizeDoctorResults(results);
    expect(summary.fail).toBe(0);
    expect(summary.total).toBe(results.length);
  });

  it('a fully-configured, fully-agreeing project passes every applicable check', () => {
    const pluginDir = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(pluginDir, {
      rootRuntimeDeps: { '@ai-sdlc/orchestrator': '^1.0.0' },
      withHooksScript: true,
    });
    mkdirSync(join(tmpDir, '.ai-sdlc', 'attestations'), { recursive: true });
    writeFileSync(
      join(tmpDir, '.ai-sdlc', 'trusted-reviewers.yaml'),
      "reviewers:\n  - identity: 'a@b.com'\n    pubkey: |\n      -----BEGIN PUBLIC KEY-----\n      AAAA\n      -----END PUBLIC KEY-----\n",
    );

    const results = runDoctorChecks(
      makeCtx(
        makeAdapters({
          runCommand: (cmd, args) => {
            if (args.includes('check-ignore') && args.includes('-q'))
              return { stdout: '', exitCode: 0 };
            if (cmd === 'gh' && args[0] === 'auth') return { stdout: '', exitCode: 0 };
            if (cmd === 'gh' && args[0] === 'repo') return { stdout: 'acme/widgets', exitCode: 0 };
            if (cmd === 'gh' && args[0] === 'api') {
              return {
                stdout: JSON.stringify({
                  required_pull_request_reviews: { required_approving_review_count: 1 },
                  required_status_checks: { contexts: ['ai-sdlc/pr-ready'] },
                }),
                exitCode: 0,
              };
            }
            if (cmd === 'node' && args[0].includes('check-plugin-version.js')) {
              return {
                stdout:
                  'ai-sdlc plugin\n- Installed: v1.0.0\n- Latest: v1.0.0\n- Status: ✓ up to date\n',
                exitCode: 0,
              };
            }
            if (cmd === 'npm') return { stdout: '1.0.0\n', exitCode: 0 };
            return { stdout: '', exitCode: 1 };
          },
        }),
      ),
    );
    const summary = summarizeDoctorResults(results);
    expect(summary.fail).toBe(0);
  });

  it('runDoctorFixes only invokes checks that declare a fix()', () => {
    const fixes = runDoctorFixes(makeCtx(makeAdapters()));
    const fixableIds = DOCTOR_CHECKS.filter((c) => c.fix).map((c) => c.id);
    expect(fixes.map((f) => f.id).sort()).toEqual(fixableIds.sort());
  });
});

describe('renderFullDoctorReport', () => {
  it('doctor and init text name the review policy page (AISDLC-746)', () => {
    const lines = renderFullDoctorReport(runDoctorChecks(makeCtx(makeAdapters())));
    expect(lines).toContain(`Review policy: ${REVIEW_POLICY_DOC}`);
    expect(REVIEW_POLICY_INIT_LINE).toContain('docs/operations/review-policy.md');
    expect(existsSync(join(__dirname, '../../../../', REVIEW_POLICY_DOC))).toBe(true);
  });

  it('renders every result with its severity glyph and a trailing summary line', () => {
    const results = runDoctorChecks(makeCtx(makeAdapters()));
    const lines = renderFullDoctorReport(results);
    expect(lines[0]).toBe('AI-SDLC Doctor');
    expect(lines.some((l) => /\d+ pass, \d+ warn, \d+ fail \(\d+ checks\)/.test(l))).toBe(true);
    for (const result of results) {
      expect(lines.some((l) => l.includes(result.id))).toBe(true);
    }
  });

  it('names the audited install path + version in the header (AISDLC-586)', () => {
    const results = runDoctorChecks(makeCtx(makeAdapters()));
    const lines = renderFullDoctorReport(results, {
      path: '/home/op/.claude/plugins/cache/ai-sdlc-local/ai-sdlc/0.18.0',
      version: '0.18.0',
      source: 'marketplace',
    });
    expect(
      lines.some((l) =>
        l.includes(
          'Auditing: /home/op/.claude/plugins/cache/ai-sdlc-local/ai-sdlc/0.18.0 (marketplace v0.18.0)',
        ),
      ),
    ).toBe(true);
  });

  it('reports "no plugin install detected" in the header when nothing resolved', () => {
    const results = runDoctorChecks(makeCtx(makeAdapters()));
    const lines = renderFullDoctorReport(results);
    expect(lines.some((l) => l === 'Auditing: no plugin install detected')).toBe(true);
  });
});

// ── checkOrphanedVitestWorkers (AISDLC-681) ─────────────────────────────

describe('checkOrphanedVitestWorkers', () => {
  const psOut = (lines: string[]) => ({ stdout: lines.join('\n') + '\n', exitCode: 0 });

  it('parses ps etime formats', () => {
    expect(parseEtimeSeconds('00:05')).toBe(5);
    expect(parseEtimeSeconds('12:30')).toBe(750);
    expect(parseEtimeSeconds('01:02:03')).toBe(3723);
    expect(parseEtimeSeconds('2-00:00:01')).toBe(172801);
    expect(parseEtimeSeconds('garbage')).toBeUndefined();
  });

  it('answers without a finding when there are no orphans', () => {
    const adapters = makeAdapters({
      runCommand: () =>
        psOut([
          '  100     1 10:00 /usr/bin/something else',
          '  200   150 15:00 node (vitest 2)', // live parent
          '  300     1 00:30 node (vitest 3)', // orphan but younger than 2 minutes
        ]),
    });
    expectAnswered(checkOrphanedVitestWorkers(makeCtx(adapters)));
  });

  it('warns on vitest workers with ppid 1 older than 2 minutes and prints the kill command', () => {
    const adapters = makeAdapters({
      runCommand: () =>
        psOut([
          '  400     1 12:00 node (vitest 1)',
          '  401     1 03:00 node /x/node_modules/vitest/dist/workers/forks.js',
          '  402     1 30:00 node server.js',
        ]),
    });
    const [r, ...rest] = checkOrphanedVitestWorkers(makeCtx(adapters));
    expect(rest).toEqual([]);
    expect(r.severity).toBe('warn');
    expect(r.remediation).toMatch(/^Verify these pids .*: kill 400 401$/);
  });

  it('pins the 2 minute age boundary (exactly 120s is not yet an orphan)', () => {
    const at = (etime: string) =>
      checkOrphanedVitestWorkers(
        makeCtx(
          makeAdapters({ runCommand: () => psOut([`  500     1 ${etime} node (vitest 1)`]) }),
        ),
      );
    expectAnswered(at('02:00'));
    expect(at('02:01')).toHaveLength(1);
  });

  it('ignores ppid-1 non-worker processes that merely mention vitest', () => {
    const adapters = makeAdapters({
      runCommand: () =>
        psOut([
          '  600     1 20:00 /usr/bin/node /srv/app --config vitest.config.ts',
          '  601     1 20:00 /sbin/launchd-job run-vitest-nightly',
          '  602     1 20:00 node /repo/node_modules/vitest/dist/workers/forks.js',
        ]),
    });
    const [r] = checkOrphanedVitestWorkers(makeCtx(adapters));
    expect(r.remediation).toMatch(/kill 602$/);
  });

  it('answers without a finding when ps fails', () => {
    const adapters = makeAdapters({ runCommand: () => ({ stdout: '', exitCode: 1 }) });
    expectAnswered(checkOrphanedVitestWorkers(makeCtx(adapters)));
  });

  it('is registered', () => {
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('orphaned-vitest-workers');
  });
});

// ── worktree-hooks (AISDLC-693) ───────────────────────────────────────

describe('worktree-hooks check', () => {
  const HOOKS_REL = '.husky/_';

  function writeHook(checkout: string): void {
    const dir = join(checkout, HOOKS_REL);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'pre-push');
    writeFileSync(file, '#!/bin/sh\n');
    chmodSync(file, 0o755);
  }

  function addWorktree(name: string, opts: { hook?: boolean; nodeModules?: boolean } = {}): string {
    const wt = join(tmpDir, '.worktrees', name);
    mkdirSync(wt, { recursive: true });
    if (opts.hook) writeHook(wt);
    if (opts.nodeModules) mkdirSync(join(wt, 'node_modules'));
    return wt;
  }

  /** Scripted git/test/pnpm over the real tmp fs; `prepared` records `pnpm --dir <wt> run prepare` calls. */
  function makeHookAdapters(prepared: string[] = []): DoctorCheckAdapters {
    return makeAdapters({
      listDir: (p) => {
        try {
          return readdirSync(p, { withFileTypes: true })
            .filter((e) => e.isDirectory())
            .map((e) => e.name);
        } catch {
          return [];
        }
      },
      runCommand: (cmd, args) => {
        if (cmd === 'git' && args[2] === 'rev-parse')
          return { stdout: `${HOOKS_REL}\n`, exitCode: 0 };
        if (cmd === 'test') {
          try {
            // Mode bits, not access(X_OK): a noexec tmpfs (the sandbox) fails X_OK for a 0755 file.
            if ((statSync(args[1]).mode & 0o111) === 0) throw new Error('not executable');
            return { stdout: '', exitCode: 0 };
          } catch {
            return { stdout: '', exitCode: 1 };
          }
        }
        if (cmd === 'pnpm' && args.join(' ').endsWith('run prepare')) {
          prepared.push(args[1]);
          writeHook(args[1]);
          return { stdout: '', exitCode: 0 };
        }
        return { stdout: '', exitCode: 1 };
      },
    });
  }

  it('lists a worktree with no hooks directory and names the main checkout hook', () => {
    writeHook(tmpDir);
    addWorktree('aisdlc-1');
    addWorktree('aisdlc-2', { hook: true });
    const results = checkWorktreeHooks(makeCtx(makeHookAdapters()));
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('worktree-hooks');
    expect(results[0].severity).toBe('warn');
    expect(results[0].title).toContain('aisdlc-1');
    expect(results[0].title).not.toContain('aisdlc-2');
    expect(results[0].title).toContain(join(tmpDir, HOOKS_REL));
  });

  it('answers without a finding when every worktree has its hook', () => {
    writeHook(tmpDir);
    addWorktree('aisdlc-1', { hook: true });
    expectAnswered(checkWorktreeHooks(makeCtx(makeHookAdapters())));
  });

  it('answers without a finding when the main checkout has no pre-push hook (none expected)', () => {
    addWorktree('aisdlc-1');
    expectAnswered(checkWorktreeHooks(makeCtx(makeHookAdapters())));
  });

  it('answers without a finding when git cannot resolve the hooks directory', () => {
    addWorktree('aisdlc-1');
    expectAnswered(checkWorktreeHooks(makeCtx(makeAdapters())));
  });

  it('--fix runs prepare only where node_modules exists and reports the skipped worktree', () => {
    writeHook(tmpDir);
    const withModules = addWorktree('aisdlc-1', { nodeModules: true });
    addWorktree('aisdlc-2');
    const prepared: string[] = [];
    const fix = fixWorktreeHooks(makeCtx(makeHookAdapters(prepared)));
    expect(prepared).toEqual([withModules]);
    expect(fix.applied).toBe(true);
    expect(fix.detail).toContain('prepared: aisdlc-1');
    expect(fix.detail).toContain('skipped (no node_modules, install first): aisdlc-2');
  });

  it('--fix is idempotent: a second run finds nothing to prepare', () => {
    writeHook(tmpDir);
    addWorktree('aisdlc-1', { nodeModules: true });
    const prepared: string[] = [];
    const ctx = makeCtx(makeHookAdapters(prepared));
    fixWorktreeHooks(ctx);
    const second = fixWorktreeHooks(ctx);
    expect(prepared).toHaveLength(1);
    expect(second.applied).toBe(false);
    expect(second.detail).toBe('no affected worktrees');
  });

  it('--fix reports a prepare that did not create the hook', () => {
    writeHook(tmpDir);
    addWorktree('aisdlc-1', { nodeModules: true });
    const adapters = makeHookAdapters();
    const base = adapters.runCommand;
    adapters.runCommand = (cmd, args) =>
      cmd === 'pnpm' ? { stdout: '', exitCode: 1 } : base(cmd, args);
    const fix = fixWorktreeHooks(makeCtx(adapters));
    expect(fix.applied).toBe(false);
    expect(fix.detail).toContain('prepare did not create hooks: aisdlc-1');
  });

  it('--fix does nothing when no pre-push hook is expected', () => {
    addWorktree('aisdlc-1', { nodeModules: true });
    const prepared: string[] = [];
    const fix = fixWorktreeHooks(makeCtx(makeHookAdapters(prepared)));
    expect(prepared).toEqual([]);
    expect(fix.applied).toBe(false);
  });

  it('is registered with a fix', () => {
    const c = DOCTOR_CHECKS.find((x) => x.id === 'worktree-hooks');
    expect(c?.fix).toBeDefined();
  });
});

// ── parent-checkout-state (AISDLC-708) ────────────────────────────────

describe('parent-checkout-state check', () => {
  function gitAdapters(opts: { branch?: string; unstaged?: string; staged?: string }) {
    return makeAdapters({
      runCommand: (cmd, args) => {
        if (cmd !== 'git') return { stdout: '', exitCode: 1 };
        if (args.includes('symbolic-ref'))
          return { stdout: `${opts.branch ?? 'main'}\n`, exitCode: 0 };
        if (args.includes('--cached')) return { stdout: opts.staged ?? '', exitCode: 0 };
        return { stdout: opts.unstaged ?? '', exitCode: 0 };
      },
    });
  }

  it('reports the unique count of diverged paths across index and working tree', () => {
    const results = checkParentCheckoutState(
      makeCtx(gitAdapters({ unstaged: 'a.ts\nb.ts\n', staged: 'b.ts\nc.ts\n' })),
    );
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('parent-checkout-state');
    expect(results[0].severity).toBe('warn');
    expect(results[0].title).toContain('3 path(s)');
    expect(results[0].remediation).toContain('reset --hard origin/main');
  });

  it('answers without a finding when the checkout is clean', () => {
    expectAnswered(checkParentCheckoutState(makeCtx(gitAdapters({}))));
  });

  it('answers without a finding when not on main (feature worktrees have local changes)', () => {
    expectAnswered(
      checkParentCheckoutState(makeCtx(gitAdapters({ branch: 'feat/x', staged: 'a.ts\n' }))),
    );
  });

  it('is registered and report-only', () => {
    const c = DOCTOR_CHECKS.find((x) => x.id === 'parent-checkout-state');
    expect(c).toBeDefined();
    expect(c?.fix).toBeUndefined();
  });
});

// ── AISDLC-750: stale index + worktree hook copies ───────────────────

describe('parent-checkout-state provable stale index (AISDLC-750)', () => {
  function staleAdapters(opts: { unstaged?: string; indexTree: string; log: string }) {
    return makeAdapters({
      runCommand: (cmd, args) => {
        if (cmd !== 'git') return { stdout: '', exitCode: 1 };
        if (args.includes('symbolic-ref')) return { stdout: 'main\n', exitCode: 0 };
        if (args.includes('write-tree')) return { stdout: `${opts.indexTree}\n`, exitCode: 0 };
        if (args.includes('log')) return { stdout: opts.log, exitCode: 0 };
        if (args.includes('--cached')) return { stdout: 'a.ts\n', exitCode: 0 };
        return { stdout: opts.unstaged ?? '', exitCode: 0 };
      },
    });
  }

  it('is red and prints the exact read-tree recovery when the index equals an ancestor tree', () => {
    const results = checkParentCheckoutState(
      makeCtx(staleAdapters({ indexTree: 't2', log: 'c1 t1\nc2 t2\n' })),
    );
    expect(results[0].severity).toBe('fail');
    expect(results[0].remediation).toContain('read-tree -u -m c2 HEAD');
  });

  it('stays a warning when there are unstaged edits', () => {
    const results = checkParentCheckoutState(
      makeCtx(staleAdapters({ unstaged: 'a.ts\n', indexTree: 't2', log: 'c2 t2\n' })),
    );
    expect(results[0].severity).toBe('warn');
  });

  it('stays a warning when no ancestor tree matches the index', () => {
    const results = checkParentCheckoutState(
      makeCtx(staleAdapters({ indexTree: 'tx', log: 'c1 t1\n' })),
    );
    expect(results[0].severity).toBe('warn');
  });
});

describe('untracked-review-ledgers check (AISDLC-793)', () => {
  const adaptersWith = (stdout: string, exitCode = 0): DoctorCheckAdapters =>
    makeAdapters({ runCommand: () => ({ stdout, exitCode }) });

  it('passes when there are no untracked ledgers', () => {
    const r = checkUntrackedReviewLedgers(makeCtx(adaptersWith('')));
    expect(r.id).toBe('untracked-review-ledgers');
    expect(r.severity).toBe('pass');
  });

  it('warns with the file list and task ids for several untracked ledgers', () => {
    const out = '.ai-sdlc/reviews/aisdlc-543.jsonl\n.ai-sdlc/reviews/aisdlc-663.5.jsonl\n';
    const r = checkUntrackedReviewLedgers(makeCtx(adaptersWith(out)));
    expect(r.severity).toBe('warn');
    expect(r.title).toContain('2 untracked review ledger(s)');
    expect(r.title).toContain('.ai-sdlc/reviews/aisdlc-543.jsonl');
    expect(r.title).toContain('aisdlc-663.5');
    expect(r.remediation).toContain('transcript-management.md');
  });

  describe('stranded worktree ledgers (AISDLC-966)', () => {
    const strandedAdapters = (opts: { completed: string[]; local: string; main: string | null }) =>
      makeAdapters({
        runCommand: (_c, args) =>
          args.includes('show')
            ? opts.main === null
              ? { stdout: '', exitCode: 128 }
              : { stdout: opts.main, exitCode: 0 }
            : { stdout: '', exitCode: 0 },
        listDir: (p) => (p.endsWith('.worktrees') ? ['aisdlc-7'] : []),
        listFiles: (p) =>
          p.endsWith('completed')
            ? opts.completed
            : p.includes('.worktrees')
              ? ['aisdlc-7.jsonl']
              : [],
        readFile: () => opts.local,
      });
    const done = ['AISDLC-7 - some task.md'];

    it('warns when a completed task ledger in a worktree is absent from main', () => {
      const r = checkUntrackedReviewLedgers(
        makeCtx(strandedAdapters({ completed: done, local: 'a\n', main: null })),
      );
      expect(r.severity).toBe('warn');
      expect(r.title).toContain('rows missing from main');
      expect(r.title).toContain('aisdlc-7/aisdlc-7.jsonl');
    });

    it('warns when main has fewer rows than the worktree copy', () => {
      const r = checkUntrackedReviewLedgers(
        makeCtx(strandedAdapters({ completed: done, local: 'a\nb\n', main: 'a\n' })),
      );
      expect(r.severity).toBe('warn');
    });

    it('passes when main already holds every row, or the task is not completed', () => {
      expect(
        checkUntrackedReviewLedgers(
          makeCtx(strandedAdapters({ completed: done, local: 'a\n', main: 'a\nb\n' })),
        ).severity,
      ).toBe('pass');
      expect(
        checkUntrackedReviewLedgers(
          makeCtx(strandedAdapters({ completed: [], local: 'a\n', main: null })),
        ).severity,
      ).toBe('pass');
    });

    it('combines with untracked parent files in one warning', () => {
      const base = strandedAdapters({ completed: done, local: 'a\n', main: null });
      const r = checkUntrackedReviewLedgers(
        makeCtx({
          ...base,
          runCommand: (_c, args) =>
            args.includes('show')
              ? { stdout: '', exitCode: 128 }
              : { stdout: '.ai-sdlc/reviews/aisdlc-9.jsonl\n', exitCode: 0 },
        }),
      );
      expect(r.title).toContain('1 untracked review ledger(s)');
      expect(r.title).toContain('rows missing from main');
    });
  });

  it('is registered, and --fix reports nothing to do when clean', () => {
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('untracked-review-ledgers');
    expect(fixUntrackedReviewLedgers(makeCtx(adaptersWith(''))).detail).toContain('no untracked');
  });

  it('--fix deletes untracked ledgers and never a tracked one (real git repo)', () => {
    const git = (...args: string[]) =>
      spawnSync('git', ['-C', tmpDir, ...args], { env: cleanGitEnv(), encoding: 'utf-8' });
    git('init', '-q', '-b', 'main');
    const dir = join(tmpDir, '.ai-sdlc', 'reviews');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'aisdlc-1.jsonl'), 'tracked\n');
    git('add', '-A');
    git('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-q', '-m', 'x');
    writeFileSync(join(dir, 'aisdlc-2.jsonl'), 'stray\n');
    const adapters = makeAdapters({
      removeFile: (p) => rmSync(p),
      runCommand: (cmd, args) => {
        const r = spawnSync(cmd, args, { env: cleanGitEnv(), encoding: 'utf-8' });
        return { stdout: r.stdout ?? '', exitCode: r.status ?? 1 };
      },
    });
    const fixed = fixUntrackedReviewLedgers(makeCtx(adapters));
    expect(fixed.applied).toBe(true);
    expect(fixed.detail).toContain('aisdlc-2.jsonl');
    expect(existsSync(join(dir, 'aisdlc-2.jsonl'))).toBe(false);
    expect(existsSync(join(dir, 'aisdlc-1.jsonl'))).toBe(true);
  });

  it('--fix without a removeFile adapter leaves the files and says so', () => {
    const out = '.ai-sdlc/reviews/aisdlc-543.jsonl\n';
    const fixed = fixUntrackedReviewLedgers(makeCtx(adaptersWith(out)));
    expect(fixed.applied).toBe(false);
    expect(fixed.detail).toContain('by hand');
  });

  it('--fix tolerates a removeFile that throws', () => {
    const out = '.ai-sdlc/reviews/aisdlc-543.jsonl\n';
    const adapters = makeAdapters({
      runCommand: () => ({ stdout: out, exitCode: 0 }),
      removeFile: () => {
        throw new Error('nope');
      },
    });
    expect(fixUntrackedReviewLedgers(makeCtx(adapters)).applied).toBe(false);
  });

  it('treats a failing git as no findings', () => {
    expect(checkUntrackedReviewLedgers(makeCtx(adaptersWith('x.jsonl', 128))).severity).toBe(
      'pass',
    );
  });
});

// ── hierarchy-launch-env (AISDLC-791) ─────────────────────────────────

describe('hierarchy-launch-env check', () => {
  const roster = {
    schemaVersion: 'v1',
    sessions: [
      {
        name: 'p-executor-alpha',
        role: 'executor',
        tmuxSession: 'p-executor-alpha',
        tmuxWindow: 'p-executor-alpha',
        status: 'running',
      },
      {
        name: 'p-executor-beta',
        role: 'executor',
        tmuxSession: 'p-executor-beta',
        tmuxWindow: 'p-executor-beta',
        status: 'running',
      },
      {
        name: 'p-gone',
        role: 'executor',
        tmuxSession: 'p-gone',
        tmuxWindow: 'p-gone',
        status: 'stopped',
      },
    ],
  };

  function adaptersFor(commands: Record<string, string>, rosterText: string | null) {
    return makeAdapters({
      readFile: (p) => (p.endsWith('hierarchy.json') ? rosterText : null),
      runCommand: (cmd, args) => {
        const target = args[args.indexOf('-t') + 1]?.replace(/^=/, '').split(':')[0] ?? '';
        return cmd === 'tmux' && target in commands
          ? { stdout: `${commands[target]}\n`, exitCode: 0 }
          : { stdout: '', exitCode: 1 };
      },
    });
  }

  it('flags a bare launch and names the relaunch next step', () => {
    const results = checkHierarchyLaunchEnv(
      makeCtx(
        adaptersFor(
          {
            'p-executor-alpha':
              "AI_SDLC_HIERARCHY_SESSION='p-executor-alpha' AI_SDLC_HIERARCHY_ROLE='executor' 'claude' --name x",
            'p-executor-beta': "'claude' --name 'p-executor-beta' '/ai-sdlc executor'",
          },
          JSON.stringify(roster),
        ),
      ),
    );
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('hierarchy-launch-env');
    expect(results[0].severity).toBe('warn');
    expect(results[0].title).toContain('p-executor-beta');
    expect(results[0].title).not.toContain('p-executor-alpha');
    expect(results[0].remediation).toContain('cli-hierarchy down --role <role>');
  });

  it('answers without a finding when every running session carries the env, has no roster, or tmux cannot say', () => {
    const good =
      'AI_SDLC_HIERARCHY_SESSION=p-executor-alpha AI_SDLC_HIERARCHY_ROLE=executor claude';
    const both = { 'p-executor-alpha': good, 'p-executor-beta': good.replace('alpha', 'beta') };
    expectAnswered(checkHierarchyLaunchEnv(makeCtx(adaptersFor(both, JSON.stringify(roster)))));
    expectAnswered(checkHierarchyLaunchEnv(makeCtx(adaptersFor(both, null))));
    expectAnswered(checkHierarchyLaunchEnv(makeCtx(adaptersFor(both, 'not json'))));
    expectAnswered(checkHierarchyLaunchEnv(makeCtx(adaptersFor({}, JSON.stringify(roster)))));
  });

  it('is registered', () => {
    expect(DOCTOR_CHECKS.find((x) => x.id === 'hierarchy-launch-env')).toBeDefined();
  });
});

describe('checkStaleRepoBuild (AISDLC-988)', () => {
  const withScript = (exitCode: number) =>
    makeAdapters({
      exists: (p) => p.endsWith('resolve-pipeline-cli.sh'),
      runCommand: () => ({ stdout: '', exitCode }),
    });

  it('warns with the rebuild command when the strict resolve check fails', () => {
    const results = checkStaleRepoBuild(makeCtx(withScript(1)));
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('stale-repo-build');
    expect(results[0].severity).toBe('warn');
    expect(results[0].remediation).toContain('pnpm --filter @ai-sdlc/pipeline-cli build');
  });

  it('passes when the build is fresh, and says it does not apply without a resolve script', () => {
    expect(checkStaleRepoBuild(makeCtx(withScript(0)))[0]?.severity).toBe('pass');
    const na = checkStaleRepoBuild(makeCtx(makeAdapters({ exists: () => false })));
    expect(na).toHaveLength(1);
    expect(na[0]?.severity).toBe('pass');
    expect(na[0]?.title).toContain('not applicable');
  });

  it('is registered', () => {
    expect(DOCTOR_CHECKS.find((x) => x.id === 'stale-repo-build')).toBeDefined();
  });
});

// ── checkIdleSessions (AISDLC-765) ──────────────────────────────────────

describe('checkIdleSessions', () => {
  const mk = (ts: string, noop: boolean): string =>
    [
      JSON.stringify({ type: 'user', message: { content: 'tick' }, timestamp: ts }),
      JSON.stringify({
        type: 'assistant',
        timestamp: ts,
        message: {
          usage: { input_tokens: 1 },
          content: noop
            ? [{ type: 'tool_use', name: 'ScheduleWakeup', input: { noop: true } }]
            : [],
        },
      }),
    ].join('\n');
  const idle = [
    mk('2026-10-10T00:00:00Z', true),
    mk('2026-10-10T00:20:00Z', true),
    mk('2026-10-10T00:45:00Z', true),
  ].join('\n');

  it('measures the trailing empty-polling run', () => {
    expect(idlePollingMinutes(idle)).toBe(45);
    expect(idlePollingMinutes(`${idle}\n${mk('2026-10-10T01:00:00Z', false)}`)).toBe(0);
    expect(idlePollingMinutes('garbage\n')).toBe(0);
  });

  it('warns after 30 minutes of empty polling', () => {
    const r = checkIdleSessions(
      makeCtx(
        makeAdapters({
          recentTranscripts: () => ['/t.jsonl'],
          readFile: () => idle,
        }),
      ),
    );
    expect(r.severity).toBe('warn');
    expect(r.title).toMatch(/45 min/);
  });

  it('passes for a short run, unreadable file, or no adapter', () => {
    const short = mk('2026-10-10T00:00:00Z', true);
    expect(
      checkIdleSessions(
        makeCtx(makeAdapters({ recentTranscripts: () => ['/t'], readFile: () => short })),
      ).severity,
    ).toBe('pass');
    expect(
      checkIdleSessions(
        makeCtx(makeAdapters({ recentTranscripts: () => ['/t'], readFile: () => null })),
      ).severity,
    ).toBe('pass');
    expect(checkIdleSessions(makeCtx(makeAdapters())).severity).toBe('pass');
  });

  it('is registered', () => {
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('idle-sessions');
  });

  it('production adapter lists recent transcripts newest first', () => {
    const home = mkdtempSync(join(tmpdir(), 'idle-home-'));
    try {
      const dir = join(home, '.claude', 'projects', 'p');
      mkdirSync(dir, { recursive: true });
      const older = join(dir, 'a.jsonl');
      const newer = join(dir, 'b.jsonl');
      const stale = join(dir, 'c.jsonl');
      for (const f of [older, newer, stale]) writeFileSync(f, '');
      writeFileSync(join(dir, 'ignore.txt'), '');
      const nowS = Date.now() / 1000;
      utimesSync(older, nowS - 100, nowS - 100);
      utimesSync(newer, nowS - 10, nowS - 10);
      utimesSync(stale, 1, 1);
      const list = buildProductionCheckAdapters().recentTranscripts!;
      expect(list(home, Date.now() - 3_600_000)).toEqual([newer, older]);
      expect(list(join(home, 'nowhere'), 0)).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

// ── backlog-drift-warnings (AISDLC-797) ───────────────────────────────

describe('backlog-drift-warnings check', () => {
  const report = (n: number) =>
    JSON.stringify(Array.from({ length: n }, () => ({ severity: 'warning' })));
  const withBacklog = (stdout: string) => {
    mkdirSync(join(tmpDir, 'backlog'), { recursive: true });
    return makeCtx(makeAdapters({ runCommand: () => ({ stdout, exitCode: 0 }) }));
  };

  it('passes and reports counts at or below the threshold', () => {
    const r = checkBacklogDriftWarnings(withBacklog(report(150)));
    expect(r.severity).toBe('pass');
    expect(r.title).toContain('150 warning(s)');
    expect(r.title).toContain('bytes');
  });

  it('warns above 150 warnings', () => {
    const r = checkBacklogDriftWarnings(withBacklog(report(151)));
    expect(r.severity).toBe('warn');
    expect(r.title).toContain('151 warnings exceed 150');
    expect(r.remediation).toContain('backlog-drift');
  });

  it('passes quietly when the report is unreadable', () => {
    expect(checkBacklogDriftWarnings(withBacklog('not json')).severity).toBe('pass');
  });

  it('passes when there is no backlog directory', () => {
    const r = checkBacklogDriftWarnings(makeCtx(makeAdapters()));
    expect(r.severity).toBe('pass');
    expect(r.title).toContain('not applicable');
  });

  it('is registered', () => {
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('backlog-drift-warnings');
  });
});

describe('checkLeasePushPreflight (AISDLC-798)', () => {
  const worktree = () => join(tmpDir, '.worktrees', 'aisdlc-9');
  const pluginModule = () => join(tmpDir, 'ai-sdlc-plugin', 'hooks', 'lib', 'trusted-policy.js');
  const ctxWith = (adapters: DoctorCheckAdapters, taskId: string | null = 'AISDLC-9') => ({
    ...makeCtx(adapters),
    ...(taskId ? { taskId } : {}),
  });
  const present = (...paths: string[]) => makeAdapters({ exists: (p) => paths.includes(p) });
  const evaluated = (stdout: string) =>
    makeAdapters({
      exists: (p) => [worktree(), pluginModule()].includes(p),
      runCommand: (cmd) =>
        cmd === 'git' ? { stdout: 'ai-sdlc/aisdlc-9-x\n', exitCode: 0 } : { stdout, exitCode: 0 },
    });

  it('answers without a finding without --task', () => {
    expectAnswered(checkLeasePushPreflight(ctxWith(makeAdapters(), null)));
  });

  it('fails when the task has no worktree', () => {
    const [r] = checkLeasePushPreflight(ctxWith(present()));
    expect(r.severity).toBe('fail');
    expect(r.title).toContain('no worktree');
  });

  it('warns when the plugin module is not in this project', () => {
    const [r] = checkLeasePushPreflight(ctxWith(present(worktree())));
    expect(r.severity).toBe('warn');
  });

  it('passes when the predicate allows', () => {
    const [r] = checkLeasePushPreflight(
      ctxWith(evaluated(JSON.stringify({ allowed: true, failing: [] }))),
    );
    expect(r.severity).toBe('pass');
  });

  it('prints the condition table with fixes when the predicate refuses', () => {
    const failing = [
      { condition: 'heartbeat', found: 'none', expected: 'a file', fix: 'write it' },
    ];
    const [r] = checkLeasePushPreflight(
      ctxWith(evaluated(JSON.stringify({ allowed: false, failing }))),
    );
    expect(r.severity).toBe('fail');
    expect(r.title).toContain('heartbeat: found none; expected a file; fix: write it');
    expect(r.remediation).toBe('write it');
  });

  it('warns when the predicate output cannot be read', () => {
    const [r] = checkLeasePushPreflight(ctxWith(evaluated('garbage')));
    expect(r.severity).toBe('warn');
  });

  it('is registered', () => {
    expect(DOCTOR_CHECKS.find((x) => x.id === 'lease-push-preflight')).toBeDefined();
  });
});

describe('config-manifest check (AISDLC-910)', () => {
  const report = {
    missing: [
      {
        id: 'trusted-reviewers',
        path: '.ai-sdlc/trusted-reviewers.yaml',
        since: '0.10.0',
        operatorInput: true,
        title:
          'missing required config .ai-sdlc/trusted-reviewers.yaml (keyring; required since 0.10.0)',
      },
    ],
    remediation: 'Run `/ai-sdlc init` to scaffold it.',
  };

  function withCli(): void {
    mkdirSync(join(tmpDir, 'pipeline-cli', 'bin'), { recursive: true });
    writeFileSync(join(tmpDir, 'pipeline-cli', 'bin', 'cli-init.mjs'), '');
  }

  it('warns when cli-init cannot be located', () => {
    const [r] = checkConfigManifest(makeCtx(makeAdapters()));
    expect(r.severity).toBe('warn');
  });

  it('fails per missing entry using the preflight wording and the init command', () => {
    withCli();
    const results = checkConfigManifest(
      makeCtx(
        makeAdapters({ runCommand: () => ({ stdout: JSON.stringify(report), exitCode: 1 }) }),
      ),
    );
    expect(results).toHaveLength(1);
    expect(results[0].severity).toBe('fail');
    expect(results[0].title).toBe(report.missing[0].title);
    expect(results[0].remediation).toContain('/ai-sdlc init');
  });

  it('passes when nothing is missing and warns on unreadable output', () => {
    withCli();
    const ok = checkConfigManifest(
      makeCtx(
        makeAdapters({
          runCommand: () => ({
            stdout: JSON.stringify({ missing: [], remediation: '' }),
            exitCode: 0,
          }),
        }),
      ),
    );
    expect(ok[0].severity).toBe('pass');
    const bad = checkConfigManifest(
      makeCtx(
        makeAdapters({ runCommand: () => ({ stdout: 'nope', exitCode: 2, stderr: 'boom' }) }),
      ),
    );
    expect(bad[0].severity).toBe('warn');
  });

  it('--fix runs cli-init --fix and reports what was created', () => {
    expect(fixConfigManifest(makeCtx(makeAdapters())).applied).toBe(false);
    withCli();
    let args: string[] = [];
    const fix = fixConfigManifest(
      makeCtx(
        makeAdapters({
          runCommand: (_c, a) => {
            args = a;
            return { stdout: 'created .ai-sdlc/review-policy.md\n', exitCode: 0 };
          },
        }),
      ),
    );
    expect(args).toContain('--fix');
    expect(fix.applied).toBe(true);
    expect(fix.detail).toContain('review-policy.md');
    const none = fixConfigManifest(
      makeCtx(makeAdapters({ runCommand: () => ({ stdout: '', exitCode: 0 }) })),
    );
    expect(none.applied).toBe(false);
  });
});

describe('pipeline-owned-ignored check (AISDLC-967)', () => {
  it('passes when git reports neither path ignored', () => {
    const a = makeAdapters({ runCommand: () => ({ stdout: '', exitCode: 1 }) });
    const r = checkPipelineOwnedNotIgnored(makeCtx(a));
    expect(r.id).toBe('pipeline-owned-ignored');
    expect(r.severity).toBe('pass');
  });

  it('fails naming the ignoring rule', () => {
    const a = makeAdapters({
      runCommand: (_c, args) =>
        args.includes('.ai-sdlc/reviews/x.jsonl')
          ? { stdout: '.gitignore:12:.ai-sdlc/reviews/\t.ai-sdlc/reviews/x.jsonl\n', exitCode: 0 }
          : { stdout: '', exitCode: 1 },
    });
    const r = checkPipelineOwnedNotIgnored(makeCtx(a));
    expect(r.severity).toBe('fail');
    expect(r.title).toContain('.gitignore:12:.ai-sdlc/reviews/');
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('pipeline-owned-ignored');
  });
});

// ── hierarchy-module (AISDLC-1061) ─────────────────────────────────

describe('hierarchy-module check', () => {
  const roster = JSON.stringify({
    sessions: [{ name: 'p-dispatch', role: 'operator-dispatch', status: 'running' }],
  });
  const ctxFor = (file: string | null | undefined, rosterText: string | null = roster) =>
    makeCtx(
      makeAdapters({
        readFile: (p) =>
          p.endsWith('hierarchy.json')
            ? rosterText
            : p.endsWith('module-p-dispatch.json')
              ? (file ?? null)
              : null,
      }),
    );

  it('warns naming cli-hierarchy up without a roster, fails on an unreadable one', () => {
    const none = checkHierarchyModule(ctxFor(null, null));
    expect(none).toHaveLength(1);
    expect(none[0]?.severity).toBe('warn');
    expect(none[0]?.remediation).toContain('cli-hierarchy up');
    expect(checkHierarchyModule(ctxFor(null, 'nope'))[0]?.severity).toBe('fail');
    expect(checkHierarchyModule(ctxFor(null, '{}'))[0]?.severity).toBe('fail');
  });

  it('warns when the roster has no running dispatch session', () => {
    const r = checkHierarchyModule(ctxFor(null, JSON.stringify({ sessions: [] })));
    expect(r[0]?.severity).toBe('warn');
    expect(r[0]?.remediation).toContain('cli-hierarchy up');
  });

  it('passes on a fresh loaded heartbeat', () => {
    const f = JSON.stringify({ state: 'loaded', at: new Date().toISOString() });
    const r = checkHierarchyModule(ctxFor(f));
    expect(r).toHaveLength(1);
    expect(r[0]?.severity).toBe('pass');
  });

  it('fails on refused, absent, stale and unreadable files', () => {
    const refused = checkHierarchyModule(
      ctxFor(JSON.stringify({ state: 'refused', reason: 'boom' })),
    );
    expect(refused[0]?.title).toContain('p-dispatch refused: boom');
    expect(refused[0]?.id).toBe('hierarchy-module');
    expect(checkHierarchyModule(ctxFor(null))[0]?.title).toContain('p-dispatch absent');
    expect(checkHierarchyModule(ctxFor('garbage'))[0]?.title).toContain('absent');
    const stale = JSON.stringify({ state: 'loaded', at: '2020-01-01T00:00:00Z' });
    expect(checkHierarchyModule(ctxFor(stale))[0]?.title).toContain('stale');
  });

  it('fails on a failing heartbeat and names the reason (AISDLC-1358)', () => {
    const r = checkHierarchyModule(
      ctxFor(JSON.stringify({ state: 'failing', reason: 'Cannot find module', at: new Date() })),
    );
    expect(r[0]?.id).toBe('hierarchy-module');
    expect(r[0]?.title).toContain('p-dispatch failing: Cannot find module');
  });

  it('is registered', () => {
    expect(DOCTOR_CHECKS.find((x) => x.id === 'hierarchy-module')).toBeDefined();
  });
});

// ── vscode-hierarchy-terminals (AISDLC-1118) ──────────────────────────

describe('vscode-hierarchy-terminals check', () => {
  const T = (iso: string) => Date.parse(iso);
  const EXT = '/home/.vscode/extensions/ai-sdlc.vscode-hierarchy-0.1.0';
  const WIN = '/proj/.ai-sdlc/dispatch/vscode-hierarchy-windows';

  function setup(opts: {
    term?: string;
    installedAt?: number | null;
    windows?: Record<string, { activatedAt: string; folders: string[] }>;
    vsixAt?: number | null;
    installExit?: number;
  }) {
    const calls: string[][] = [];
    const windows = opts.windows ?? {};
    const adapters = makeAdapters({
      env: opts.term === undefined ? {} : { TERM_PROGRAM: opts.term },
      homeDir: () => '/home',
      exists: (p) => p.endsWith('.vsix') && opts.vsixAt !== null && opts.vsixAt !== undefined,
      listDir: (p) =>
        p === '/home/.vscode/extensions' && opts.installedAt !== undefined
          ? ['other.ext-1.0.0', 'ai-sdlc.vscode-hierarchy-0.1.0']
          : [],
      listFiles: (p) => (p === WIN ? [...Object.keys(windows), 'note.txt'] : []),
      readFile: (p) => {
        const name = p.slice(WIN.length + 1);
        return name in windows ? JSON.stringify(windows[name]) : name === 'bad.json' ? '{' : null;
      },
      fileMtimeMs: (p) => (p === EXT ? (opts.installedAt ?? null) : (opts.vsixAt ?? null)),
      runCommand: (cmd, args) => {
        calls.push([cmd, ...args]);
        return { stdout: '', stderr: 'boom', exitCode: opts.installExit ?? 0 };
      },
    });
    return { ctx: makeCtx(adapters, '/proj'), calls };
  }

  const win = (iso: string, folder = '/proj') => ({ activatedAt: iso, folders: [folder] });

  it('answers without a finding outside VS Code', () => {
    expectAnswered(checkVscodeHierarchyTerminals(setup({}).ctx));
    expectAnswered(checkVscodeHierarchyTerminals(setup({ term: 'iTerm.app' }).ctx));
  });

  it('warns with the install command when the extension is missing', () => {
    const r = checkVscodeHierarchyTerminals(setup({ term: 'vscode' }).ctx);
    expect(r[0].severity).toBe('warn');
    expect(r[0].remediation).toContain('code --install-extension');
  });

  it('warns to reload when installed after the last activation, passes after reload', () => {
    const stale = setup({
      term: 'vscode',
      installedAt: T('2026-10-29T16:39:00Z'),
      windows: { '1.json': win('2026-10-29T16:37:00Z'), 'bad.json': win('x') },
    });
    const r = checkVscodeHierarchyTerminals(stale.ctx);
    expect(r).toHaveLength(1);
    expect(r[0].severity).toBe('warn');
    expect(r[0].title).toContain('not active in this window');
    expect(r[0].remediation).toContain('Reload Window');
    const fresh = setup({
      term: 'vscode',
      installedAt: T('2026-10-29T16:39:00Z'),
      windows: { '1.json': win('2026-10-29T16:41:00Z') },
    });
    expect(checkVscodeHierarchyTerminals(fresh.ctx)[0].severity).toBe('pass');
  });

  it('warns when no window has activated at all', () => {
    const r = checkVscodeHierarchyTerminals(setup({ term: 'vscode', installedAt: 1 }).ctx);
    expect(r[0].severity).toBe('warn');
  });

  it('flags the nested workspace naming both folders', () => {
    const r = checkVscodeHierarchyTerminals(
      setup({
        term: 'vscode',
        installedAt: 1,
        windows: {
          '1.json': win('2026-10-29T16:41:00Z', '/proj'),
          '2.json': win('2026-10-29T16:41:00Z', '/'),
          '3.json': win('2026-10-29T16:41:00Z', '/elsewhere'),
        },
      }).ctx,
    );
    const nested = r.find((x) => x.id.endsWith('nested-workspace'));
    expect(nested?.severity).toBe('warn');
    expect(nested?.title).toContain('/proj');
    expect(nested?.remediation).toContain('aiSdlc.hierarchy.enabled');
  });

  it('fix reinstalls a stale vsix and tells the user to reload', () => {
    const s = setup({ term: 'vscode', installedAt: 10, vsixAt: 20 });
    const f = fixVscodeHierarchyTerminals(s.ctx);
    expect(f.applied).toBe(true);
    expect(f.detail).toContain('Reload Window');
    expect(s.calls[0][0]).toBe('code');
    expect(s.calls[0]).toContain('--install-extension');
    expect(fixVscodeHierarchyTerminals(setup({ term: 'vscode', vsixAt: 20 }).ctx).applied).toBe(
      true,
    );
  });

  it('fix is a no-op outside VS Code, without a vsix, when current, and reports failure', () => {
    expect(fixVscodeHierarchyTerminals(setup({}).ctx).applied).toBe(false);
    expect(fixVscodeHierarchyTerminals(setup({ term: 'vscode' }).ctx).detail).toContain('package');
    const cur = setup({ term: 'vscode', installedAt: 30, vsixAt: 20 });
    expect(fixVscodeHierarchyTerminals(cur.ctx).applied).toBe(false);
    expect(cur.calls).toEqual([]);
    const bad = fixVscodeHierarchyTerminals(
      setup({ term: 'vscode', vsixAt: 20, installExit: 1 }).ctx,
    );
    expect(bad.applied).toBe(false);
    expect(bad.detail).toContain('boom');
  });

  it('is registered with a fix', () => {
    expect(DOCTOR_CHECKS.find((x) => x.id === 'vscode-hierarchy-terminals')?.fix).toBeDefined();
  });
});

// ── hook-env-hygiene (AISDLC-1129) ────────────────────────────────────

describe('hook-env-hygiene check', () => {
  const calls: string[] = [];
  beforeEach(() => {
    calls.length = 0;
  });

  function hookAdapters(hooks: Record<string, string>) {
    return makeAdapters({
      listFiles: () => Object.keys(hooks),
      readFile: (p) => hooks[p.split('/').pop() ?? ''] ?? null,
      runCommand: (cmd) => {
        calls.push(cmd);
        return { stdout: '', exitCode: 0 };
      },
    });
  }
  const UNSET = 'unset GIT_DIR GIT_WORK_TREE';

  it.each([
    `set -eu\n\n# note\n${UNSET} GIT_PREFIX\nnode a.mjs\n`,
    `A=1\nB="$HOME/x y"\nexport C=2 D\nunset GIT_DIR\nunset GIT_WORK_TREE # c\nnpm test\n`,
    `${UNSET} 2>/dev/null || true\nif true; then npm test; fi\n`,
    'unset GIT_DIR \\\n  GIT_WORK_TREE\nnpm test\n',
    'env -u GIT_DIR -u GIT_WORK_TREE npm test\nenv --unset=GIT_DIR -uGIT_WORK_TREE npx x\n',
    'unset GIT_DIR\nenv -u GIT_WORK_TREE npm test\n',
    ':\n# nothing runs\n',
  ])('reads as clean: %j', (text) => {
    expect(readHookEnvHygiene(text)).toBe('clean');
  });

  it.each([
    'npm test\n',
    `echo hi\n${UNSET}\n`,
    './scripts/gate.sh\n',
    `npx a && ${UNSET}\n`,
    'unset GIT_DIR\nnode a.mjs\n',
    `${UNSET.replace('unset', 'unset -f')}\nnpm test\n`,
    'unset GIT_DIR GIT_WORK_TREE_X\nnpm test\n',
    `unset GIT_DIR\nexport GIT_DIR=/x\nunset GIT_WORK_TREE\nnpm test\n`,
    'A=1 npm test\n',
    'env -u GIT_DIR npm test\n',
    'env -u GIT_DIR -u GIT_WORK_TREE npm test\nnpx x\n',
  ])('reads as leaking: %j', (text) => {
    expect(readHookEnvHygiene(text)).toBe('leaking');
  });

  it.each([
    `if true; then\n  npx lint-staged\nfi\n${UNSET}\n`,
    `X=$(npm test)\n${UNSET}\n`,
    `X="\`npm test\`"\n${UNSET}\n`,
    `X='multi\nline'\n${UNSET}\n`,
    `export X=$(date)\n${UNSET}\n`,
    `. "$(dirname -- "$0")/_/husky.sh"\n${UNSET}\n`,
    'exit 0\nnode a.mjs\n',
    'gate() {\n  npm test\n}\n',
    `set -e; npm test\n`,
    'unset GIT_DIR; npm test\n',
    'env -u GIT_DIR -u GIT_WORK_TREE a && b\n',
  ])('reads as unreadable: %j', (text) => {
    expect(readHookEnvHygiene(text)).toBe('unreadable');
  });

  it('maps verdicts to severities without running any command', () => {
    const pass = checkHookEnvHygiene(makeCtx(hookAdapters({ 'pre-push': `${UNSET}\nnpm t\n` })));
    expect(pass.severity).toBe('pass');
    const fail = checkHookEnvHygiene(
      makeCtx(hookAdapters({ 'commit-msg': `${UNSET}\nx\n`, 'pre-push': 'echo hi\n' })),
    );
    expect(fail.severity).toBe('fail');
    expect(fail.title).toContain('pre-push');
    expect(fail.title).not.toContain('commit-msg');
    const warn = checkHookEnvHygiene(makeCtx(hookAdapters({ 'pre-commit': 'exit 0\n' })));
    expect(warn.severity).toBe('warn');
    expect(calls).toEqual([]);
  });

  it('skips files that are not git hooks', () => {
    const r = checkHookEnvHygiene(
      makeCtx(hookAdapters({ 'README.md': 'npm test\n', 'helpers.sh': 'npm test\n' })),
    );
    expect(r.severity).toBe('pass');
    expect(r.title).toMatch(/^0 /);
  });

  it.each([
    ['pre-commit', 'npm test\ntouch "$MARKER"\n'],
    ['pre-commit', 'if true; then\n  npx lint-staged\nfi\n'],
  ])('plain doctor runs nothing from .husky/%s', (name, body) => {
    const marker = join(tmpDir, 'marker');
    const log = join(tmpDir, 'tool-log');
    const bin = join(tmpDir, 'bin');
    mkdirSync(bin);
    mkdirSync(join(tmpDir, '.husky'));
    for (const tool of ['npm', 'npx', 'gh', 'launchctl', 'tmux', 'code']) {
      writeFileSync(join(bin, tool), `#!/bin/sh\necho ${tool} >> "${log}"\n`);
      chmodSync(join(bin, tool), 0o755);
    }
    writeFileSync(join(tmpDir, '.husky', name), body.replace('$MARKER', marker));
    writeFileSync(join(tmpDir, '.husky', 'README.md'), `touch "${marker}"\n`);
    const saved = process.env.PATH;
    process.env.PATH = `${bin}:/usr/bin:/bin`;
    try {
      const adapters = {
        ...buildProductionCheckAdapters(),
        homeDir: () => join(tmpDir, '__home__'),
        env: {},
      };
      const results = runDoctorChecks(makeCtx(adapters));
      expect(results.some((r) => r.id === 'hook-env-hygiene')).toBe(true);
    } finally {
      process.env.PATH = saved;
    }
    expect(existsSync(marker)).toBe(false);
    const ran = existsSync(log) ? readFileSync(log, 'utf-8') : '';
    expect(ran).not.toMatch(/^(npm|npx)$/m);
  });

  it('passes on the real .husky hooks of this repository', () => {
    const repoRoot = join(__dirname, '..', '..', '..', '..');
    const r = checkHookEnvHygiene(makeCtx(buildProductionCheckAdapters(), repoRoot));
    expect(r.severity).toBe('pass');
    expect(r.title).toMatch(/^3 /);
  });
});

describe('AISDLC-1327: plugin install entries', () => {
  function layout(entries: unknown[] | null, versions = ['1.0.0', '2.0.0']) {
    const home = join(tmpDir, '__home__');
    const cache = join(home, '.claude', 'plugins', 'cache', 'mp', 'ai-sdlc');
    for (const v of versions) {
      mkdirSync(join(cache, v), { recursive: true });
      writeFileSync(join(cache, v, 'plugin.json'), JSON.stringify({ version: v }));
    }
    const registry = join(home, '.claude', 'plugins', 'installed_plugins.json');
    if (entries) {
      writeFileSync(registry, JSON.stringify({ version: 2, plugins: { 'ai-sdlc@mp': entries } }));
    }
    const adapters = makeAdapters({
      listDir: (p) => {
        try {
          return readdirSync(p);
        } catch {
          return [];
        }
      },
    });
    return { cache, registry, ctx: makeCtx(adapters, join(tmpDir, 'proj', 'sub')) };
  }

  it('resolvePluginInstall prefers the matching project entry over the user entry', () => {
    const { cache, ctx } = layout([
      {
        scope: 'user',
        installPath: join(tmpDir, '__home__/.claude/plugins/cache/mp/ai-sdlc/2.0.0'),
      },
      {
        scope: 'project',
        projectPath: join(tmpDir, 'proj'),
        installPath: join(tmpDir, '__home__/.claude/plugins/cache/mp/ai-sdlc/1.0.0'),
        version: '1.0.0',
      },
    ]);
    expect(resolvePluginInstall(ctx)?.path).toBe(join(cache, '1.0.0'));
  });

  it('falls back to the user entry when no project entry matches', () => {
    const { cache, ctx } = layout([
      {
        scope: 'project',
        projectPath: '/elsewhere',
        installPath: join(tmpDir, '__home__/.claude/plugins/cache/mp/ai-sdlc/2.0.0'),
      },
      {
        scope: 'user',
        installPath: join(tmpDir, '__home__/.claude/plugins/cache/mp/ai-sdlc/1.0.0'),
      },
    ]);
    expect(resolvePluginInstall(ctx)?.path).toBe(join(cache, '1.0.0'));
  });

  it('takes the nearest ancestor when two project entries match', () => {
    const { cache, ctx } = layout([
      {
        scope: 'project',
        projectPath: tmpDir,
        installPath: join(tmpDir, '__home__/.claude/plugins/cache/mp/ai-sdlc/2.0.0'),
      },
      {
        scope: 'local',
        projectPath: join(tmpDir, 'proj'),
        installPath: join(tmpDir, '__home__/.claude/plugins/cache/mp/ai-sdlc/1.0.0'),
      },
    ]);
    expect(resolvePluginInstall(ctx)?.path).toBe(join(cache, '1.0.0'));
  });

  it('check warns for a stale entry naming its project path and version', () => {
    const { ctx } = layout([
      {
        scope: 'project',
        projectPath: '/old/project',
        installPath: join(tmpDir, '__home__/.claude/plugins/cache/mp/ai-sdlc/1.0.0'),
        version: '1.0.0',
      },
    ]);
    const r = checkPluginInstallEntries(ctx);
    expect(r.severity).toBe('warn');
    expect(r.title).toContain('/old/project');
    expect(r.title).toContain('v1.0.0');
  });

  it('check fails when the project entry points at a missing folder', () => {
    const { ctx } = layout([
      { scope: 'project', projectPath: join(tmpDir, 'proj'), installPath: join(tmpDir, 'gone') },
    ]);
    expect(checkPluginInstallEntries(ctx).severity).toBe('fail');
  });

  it('check passes without a registry file and when every entry is newest', () => {
    expect(checkPluginInstallEntries(layout(null).ctx).severity).toBe('pass');
    const { ctx } = layout([
      {
        scope: 'user',
        installPath: join(tmpDir, '__home__/.claude/plugins/cache/mp/ai-sdlc/2.0.0'),
        version: '2.0.0',
      },
    ]);
    const r = checkPluginInstallEntries(ctx);
    expect(r.severity).toBe('pass');
  });

  it('writes nothing: cache folders and registry stay byte-identical after check and fix', () => {
    const { cache, registry, ctx } = layout([
      {
        scope: 'project',
        projectPath: '/old/project',
        installPath: join(tmpDir, '__home__/.claude/plugins/cache/mp/ai-sdlc/1.0.0'),
        version: '1.0.0',
      },
    ]);
    const before = readFileSync(registry, 'utf-8');
    checkPluginInstallEntries(ctx);
    const check = DOCTOR_CHECKS.find((c) => c.id === 'plugin-install-entries')!;
    expect(check.fix).toBeUndefined();
    runDoctorFixes(ctx, [check]);
    expect(readFileSync(registry, 'utf-8')).toBe(before);
    expect(readdirSync(cache).sort()).toEqual(['1.0.0', '2.0.0']);
  });

  it('is registered in the doctor registry', () => {
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('plugin-install-entries');
  });
});

// ── checkRequiredContextsPosted (AISDLC-1352) ───────────────────────────

describe('checkRequiredContextsPosted (AISDLC-1352)', () => {
  const GATE = 'jobs:\n  gate:\n    name: ai-sdlc/pr-ready\n    runs-on: ubuntu-latest\n';
  const UPLOAD = 'jobs:\n  cov:\n    steps:\n      - uses: codecov/codecov-action@v5\n';
  const run = (contexts: string[], workflows: Record<string, string>, ghFails = false) =>
    checkRequiredContextsPosted(
      makeCtx(
        makeAdapters({
          listFiles: () => Object.keys(workflows),
          readFile: (p) => workflows[p.split('/').pop() ?? ''] ?? null,
          runCommand: (_cmd, args) => {
            if (ghFails) return { stdout: 'boom', exitCode: 1 };
            if (args[0] === 'repo') return { stdout: 'o/r main', exitCode: 0 };
            return {
              stdout: JSON.stringify({ required_status_checks: { contexts } }),
              exitCode: 0,
            };
          },
        }),
      ),
    );

  it('fails and names codecov/patch when nothing uploads to Codecov', () => {
    const r = run(['ai-sdlc/pr-ready', 'codecov/patch'], { 'gate.yml': GATE });
    expect(r.severity).toBe('fail');
    expect(r.title).toContain('codecov/patch');
    expect(r.title).not.toContain('ai-sdlc/pr-ready`');
  });

  it('passes when every context is a job name or an uploaded Codecov check', () => {
    const r = run(['ai-sdlc/pr-ready', 'codecov/patch'], { 'gate.yml': GATE, 'ci.yml': UPLOAD });
    expect(r.severity).toBe('pass');
  });

  it('matches a templated job name', () => {
    const wf = 'jobs:\n  t:\n    name: test (${{ matrix.node }})\n';
    expect(run(['test (20)'], { 'ci.yml': wf }).severity).toBe('pass');
  });

  it('reports not checked (warn, not pass) when gh api fails', () => {
    const r = run(['x'], { 'gate.yml': GATE }, true);
    expect(r.severity).toBe('warn');
    expect(r.title).toContain('not checked');
  });

  it('reports not checked when no workflow files exist', () => {
    const r = run(['ai-sdlc/pr-ready'], {});
    expect(r.severity).toBe('warn');
    expect(r.title).toContain('not checked');
  });
});

describe('checkMergePolicy (AISDLC-1351)', () => {
  const run = (yaml: string | null) => {
    if (yaml !== null) {
      mkdirSync(join(tmpDir, '.ai-sdlc'), { recursive: true });
      writeFileSync(join(tmpDir, '.ai-sdlc', 'agent-role.yaml'), yaml);
    }
    return checkMergePolicy(makeCtx(makeAdapters()));
  };
  const gov = (body: string) => `spec:\n  governance:\n${body}`;

  it('warns with no file and fails on unreadable YAML or no governance block', () => {
    expect(run(null).severity).toBe('warn');
    expect(checkMergePolicy(makeCtx(makeAdapters({ readFile: () => 'a: [' }))).severity).toBe(
      'fail',
    );
    expect(run('spec:\n  role: x\n').severity).toBe('fail');
  });

  it('fails when a key is missing, malformed, or not a list', () => {
    expect(run(gov('    allowMerge: never\n')).title).toContain('mergeAuthors, operational');
    const bad = run(gov('    allowMerge: yes\n    mergeAuthors: []\n    operational: []\n'));
    expect(bad.severity).toBe('fail');
    expect(bad.title).toContain('allowMerge');
    expect(
      run(gov('    allowMerge: never\n    mergeAuthors: a\n    operational: []\n')).severity,
    ).toBe('fail');
  });

  it('passes with the three keys stated, saying when merging is off', () => {
    const never = run(gov('    allowMerge: never\n    mergeAuthors: []\n    operational: []\n'));
    expect(never.severity).toBe('pass');
    expect(never.title).toContain('merging is off');
    const on = run(
      gov(
        '    allowMerge: onGreenClean\n    mergeAuthors: [a]\n    operational: [land-eligible-prs]\n',
      ),
    );
    expect(on.severity).toBe('pass');
    expect(on.title).not.toContain('merging is off');
  });
});

// ── Prerequisite checks (AISDLC-1356) ─────────────────────────────────────

describe('prerequisite checks (AISDLC-1356)', () => {
  const write = (rel: string, text: string): void => {
    mkdirSync(dirname(join(tmpDir, rel)), { recursive: true });
    writeFileSync(join(tmpDir, rel), text);
  };

  it('gh-auth fails on a non-zero exit and passes on zero', () => {
    const bad = checkGhAuth(
      makeCtx(makeAdapters({ runCommand: () => ({ stdout: '', exitCode: 1 }) })),
    );
    expect(bad.severity).toBe('fail');
    expect(bad.remediation).toContain('gh auth login');
    const ok = checkGhAuth(
      makeCtx(makeAdapters({ runCommand: () => ({ stdout: '', exitCode: 0 }) })),
    );
    expect(ok.severity).toBe('pass');
  });

  it('backlog-tasks warns when missing and --fix creates it', () => {
    const ctx = makeCtx(makeAdapters());
    expect(checkBacklogTasks(ctx).severity).toBe('warn');
    expect(fixBacklogTasks(ctx).applied).toBe(true);
    expect(existsSync(join(tmpDir, 'backlog', 'tasks'))).toBe(true);
    expect(checkBacklogTasks(ctx).severity).toBe('pass');
    expect(fixBacklogTasks(ctx).applied).toBe(false);
  });

  it('webhook-config warns without a secret, warns without a feed, passes with both', () => {
    expect(checkWebhookConfig(makeCtx(makeAdapters())).severity).toBe('warn');
    const noFeed = makeCtx(makeAdapters({ env: { AI_SDLC_WEBHOOK_SECRET: 's' } }));
    const r = checkWebhookConfig(noFeed);
    expect(r.severity).toBe('warn');
    expect(r.title).toContain('no feed');
    write(
      '.ai-sdlc/dispatch/webhook.json',
      JSON.stringify({ pid: 1, port: 2, feed: { kind: 'gh-forward' } }),
    );
    expect(checkWebhookConfig(noFeed).severity).toBe('pass');
  });

  it('webhook-config reads the secret file, and names a refused one (AISDLC-1705)', () => {
    const board = join(tmpDir, '.ai-sdlc', 'dispatch');
    write(
      '.ai-sdlc/dispatch/webhook.json',
      JSON.stringify({ pid: 1, port: 2, feed: { kind: 'gh-forward' } }),
    );
    const ctx = makeCtx(makeAdapters({ env: { HOME: join(tmpDir, 'home') } }));
    expect(checkWebhookConfig(ctx).severity).toBe('warn');
    const env = { HOME: join(tmpDir, 'home') };
    ensureWebhookSecretFile({ boardDir: board, env });
    expect(checkWebhookConfig(ctx).severity).toBe('pass');
    chmodSync(webhookSecretPath({ boardDir: board, env })!, 0o644);
    expect(checkWebhookConfig(ctx).title).toContain('group or others can read it');
  });

  it('scheduler-alive warns with no record or a dead pid, passes with a live pid', () => {
    const alive = (v: boolean) => makeCtx(makeAdapters({ isPidAlive: () => v }));
    expect(checkSchedulerAlive(alive(true)).severity).toBe('warn');
    write('.ai-sdlc/dispatch/reconcile-scheduler.json', JSON.stringify({ pid: 4242 }));
    const dead = checkSchedulerAlive(alive(false));
    expect(dead.severity).toBe('warn');
    expect(dead.remediation).toContain('cli-hierarchy up');
    expect(checkSchedulerAlive(alive(true)).severity).toBe('pass');
  });

  it('node-version fails when .nvmrc is not installed under nvm, passes when it is', () => {
    write('.nvmrc', '22.23.2\n');
    const withInstalled = (dirs: string[]) =>
      makeCtx(makeAdapters({ listDir: () => dirs, env: { NVM_DIR: '/nvm' } }));
    const bad = checkNodeVersion(withInstalled(['v20.1.0']));
    expect(bad.severity).toBe('fail');
    expect(bad.remediation).toContain('nvm install 22.23.2');
    expect(checkNodeVersion(withInstalled(['v22.23.2'])).severity).toBe('pass');
  });

  it('node-version fails when the running Node is below the engines floor', () => {
    write('package.json', JSON.stringify({ engines: { node: '>=22.22.1' } }));
    const at = (v: string) => makeCtx(makeAdapters({ nodeVersion: () => v }));
    expect(checkNodeVersion(at('20.0.0')).severity).toBe('fail');
    expect(checkNodeVersion(at('22.22.1')).severity).toBe('pass');
  });

  it('review-config names whether the file or the default applies', () => {
    expect(checkReviewConfig(makeCtx(makeAdapters())).title).toContain('built-in default');
    write('.ai-sdlc/review-config.yaml', 'x: 1\n');
    expect(checkReviewConfig(makeCtx(makeAdapters())).title).toContain('is present');
  });

  it('every registered check returns a result against an empty project', () => {
    const empty = mkdtempSync(join(tmpdir(), 'doctor-empty-'));
    try {
      const ctx = makeCtx(makeAdapters({ exists: () => false, readFile: () => null }), empty);
      // AISDLC-1918: without Codex the `codex` check reports nothing, by design.
      const silent = DOCTOR_CHECKS.filter((c) => c.id !== 'codex')
        .filter((c) => {
          const out = c.run(ctx);
          return (Array.isArray(out) ? out.length : 1) === 0;
        })
        .map((c) => c.id);
      expect(silent, 'checks that returned no result').toEqual([]);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it('doctor.md --fix sentence names only manifest entry ids', async () => {
    const md = readFileSync(
      join(__dirname, '../../../../ai-sdlc-plugin/commands/doctor.md'),
      'utf-8',
    );
    const m = /`--fix`\s+scaffolds the entries that need no operator input \(([^)]*)\)/.exec(md);
    expect(m).not.toBeNull();
    const named = m![1].split(',').map((x) => x.trim().replace(/ /g, '-'));
    const manifest = readFileSync(
      join(__dirname, '../../../../pipeline-cli/src/config-manifest/manifest.ts'),
      'utf-8',
    );
    const ids = [...manifest.matchAll(/^\s{4}id: '([^']+)'/gm)].map((x) => x[1]);
    expect(ids.length).toBeGreaterThan(0);
    for (const n of named) expect(ids, n).toContain(n);
    expect(md).not.toContain('reviewer set');
  });
});

describe('checkMemoryDirectory (AISDLC-1395)', () => {
  it('warns, naming the resolved default folder and the fix line, when .claude/memory has no setting', () => {
    mkdirSync(join(tmpDir, '.claude', 'memory'), { recursive: true });
    const home = join(tmpDir, '__home__');
    const r = checkMemoryDirectory(makeCtx(makeAdapters({ homeDir: () => home })));
    expect(r.severity).toBe('warn');
    expect(r.title).toContain(join(home, '.claude', 'projects'));
    expect(r.remediation).toContain(MEMORY_DIR_FIX_LINE);
    expect(r.remediation).toContain('.claude/settings.local.json');
    expect(JSON.stringify(r.anonymizableEvidence)).not.toContain(tmpDir);
  });

  it('passes when settings.local.json sets autoMemoryDirectory to .claude/memory', () => {
    mkdirSync(join(tmpDir, '.claude', 'memory'), { recursive: true });
    writeFileSync(
      join(tmpDir, '.claude', 'settings.local.json'),
      JSON.stringify({ autoMemoryDirectory: '.claude/memory' }),
    );
    const r = checkMemoryDirectory(makeCtx(makeAdapters()));
    expect(r.severity).toBe('pass');
  });

  it('passes when there is no .claude/memory folder and no setting', () => {
    const r = checkMemoryDirectory(makeCtx(makeAdapters()));
    expect(r.severity).toBe('pass');
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('memory-directory');
  });
});

// ── checkContextRetrieval (AISDLC-1766) ─────────────────────────────────

describe('checkContextRetrieval', () => {
  const DAY = 24 * 60 * 60_000;
  const rows = (n: number, outcome: string, ageDays = 1) =>
    Array.from({ length: n }, () =>
      JSON.stringify({
        kind: 'load',
        id: '',
        at: new Date(Date.now() - ageDays * DAY).toISOString(),
        outcome,
      }),
    );
  const write = (lines: string[]) => {
    const dir = join(tmpDir, '.ai-sdlc', 'context', 'sessions');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 's1.jsonl'), lines.join('\n') + '\n');
    writeFileSync(join(dir, 's1.turns.json'), '{}');
  };
  const run = (env: NodeJS.ProcessEnv = {}) =>
    checkContextRetrieval(
      makeCtx(makeAdapters({ env, listFiles: (p) => (existsSync(p) ? readdirSync(p) : []) })),
    );

  it('warns on 20 recent failed rows, with counts and that no CLI was found', () => {
    write([...rows(15, 'error'), ...rows(5, 'timeout'), 'not json', 'null']);
    const r = run();
    expect(r.severity).toBe('warn');
    expect(r.title).toContain('all 20 load rows');
    expect(r.title).toContain('15 error, 5 timeout');
    expect(r.remediation).toContain('No cli-context was found');
  });

  it('names the resolved cli-context path: env, plugin copy, PIPELINE_CLI_BIN', () => {
    write(rows(20, 'error'));
    expect(run({ AI_SDLC_CONTEXT_CLI: '/x/cli-context' }).remediation).toContain('/x/cli-context');
    const plugin = join(tmpDir, 'ai-sdlc-plugin');
    writePluginManifests(plugin);
    const bin = join(plugin, 'node_modules', '@ai-sdlc', 'pipeline-cli', 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'cli-context.mjs'), '');
    expect(run().remediation).toContain(join(bin, 'cli-context.mjs'));
    const other = join(tmpDir, 'other-bin');
    mkdirSync(other);
    writeFileSync(join(other, 'cli-context.mjs'), '');
    expect(run({ PIPELINE_CLI_BIN: other }).remediation).toContain(other);
  });

  it.each(['empty', 'hits'])('passes when one row is %s', (outcome) => {
    write([...rows(30, 'error'), ...rows(1, outcome)]);
    expect(run().severity).toBe('pass');
  });

  it('passes with fewer than 20 rows, ignoring skip and premark rows', () => {
    write([
      ...rows(19, 'error'),
      JSON.stringify({ kind: 'skip', at: new Date().toISOString() }),
      JSON.stringify({ kind: 'premark', at: new Date().toISOString() }),
    ]);
    expect(run().severity).toBe('pass');
  });

  it('passes when all rows are older than 7 days, or there is no directory', () => {
    expect(run().severity).toBe('pass');
    write(rows(40, 'error', 8));
    expect(run().severity).toBe('pass');
    expect(checkContextRetrieval(makeCtx(makeAdapters())).severity).toBe('pass');
  });

  it('is registered in the check registry', () => {
    expect(DOCTOR_CHECKS.map((c) => c.id)).toContain('context-retrieval');
  });
});
