/** The `loadout` step of `ai-sdlc setup` (AISDLC-1783), against the real `cli-hierarchy`. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { cliHierarchyBin, loadoutStep, type LoadoutRunner } from './setup-loadout.js';
import { productionSetupAdapters, renderSetupReport, runSetup } from './setup.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const bin = join(repoRoot, 'pipeline-cli', 'bin', 'cli-hierarchy.mjs');

let base: string;
let dir: string;
let claudeDir: string;
let env: NodeJS.ProcessEnv;

const writeJson = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};

/** A machine with the ai-sdlc plugin, one other plugin and one user server. */
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'setup-loadout-'));
  dir = join(base, 'project');
  claudeDir = join(base, 'claude');
  mkdirSync(dir, { recursive: true });
  const plugins: Record<string, unknown[]> = {};
  const enabledPlugins: Record<string, boolean> = {};
  for (const name of ['ai-sdlc', 'other']) {
    const installPath = join(base, 'plugins', name);
    writeJson(join(installPath, '.mcp.json'), { mcpServers: { [name]: { command: 'x' } } });
    plugins[`${name}@market`] = [{ scope: 'user', installPath }];
    enabledPlugins[`${name}@market`] = true;
  }
  writeJson(join(claudeDir, 'plugins', 'installed_plugins.json'), { plugins });
  writeJson(join(claudeDir, 'settings.json'), { enabledPlugins });
  writeJson(join(claudeDir, '.claude.json'), { mcpServers: { mail: { command: 'x' } } });
  env = { ...process.env, HOME: base, CLAUDE_CONFIG_DIR: claudeDir };
  delete env.AI_SDLC_HIERARCHY_ROLE;
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true });
});

const real: LoadoutRunner = (cwd, args) => {
  try {
    const stdout = execFileSync(process.execPath, [bin, ...args], {
      cwd,
      env,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { stdout, exitCode: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; status?: number };
    return { stdout: e.stdout ?? '', stderr: e.stderr ?? '', exitCode: e.status ?? 1 };
  }
};

const configFile = () => join(dir, '.ai-sdlc', 'dispatch', 'config.json');
const changesFile = () => join(dir, '.ai-sdlc', 'dispatch', 'loadout-changes.jsonl');
const sessions = () =>
  (JSON.parse(readFileSync(configFile(), 'utf-8')) as { sessions: Record<string, unknown> })
    .sessions;
const suggested = { mcpServers: [], plugins: { 'other@market': false }, connectors: false };

describe('setup loadout step', () => {
  it('writes the suggested set for dispatch and executors, and nothing for the planner', () => {
    const step = loadoutStep(dir, real);
    expect(step.status).toBe('done');
    expect(step.changed).toBe(true);
    expect(sessions()).toEqual({ 'operator-dispatch': suggested, executor: suggested });
    expect(step.details.join('\n')).toContain('cli-hierarchy loadout set planner');
    expect(step.details.join('\n')).toContain('undo with');
  });

  it('is skipped on a second run and changes no file', () => {
    loadoutStep(dir, real);
    const before = [readFileSync(configFile(), 'utf-8'), readFileSync(changesFile(), 'utf-8')];
    const step = loadoutStep(dir, real);
    expect(step.status).toBe('skipped');
    expect(step.changed).toBe(false);
    expect([readFileSync(configFile(), 'utf-8'), readFileSync(changesFile(), 'utf-8')]).toEqual(
      before,
    );
  });

  it('keeps an existing entry unchanged', () => {
    const mine = { plugins: { 'other@market': false } };
    writeJson(configFile(), { sessions: { executor: mine } });
    const step = loadoutStep(dir, real);
    expect(step.status).toBe('done');
    expect(step.reason).toContain('executor already has an entry');
    expect(sessions()).toEqual({ executor: mine, 'operator-dispatch': suggested });
  });

  it('writes nothing when there is nothing to switch off', () => {
    writeJson(join(claudeDir, 'settings.json'), {
      enabledPlugins: { 'ai-sdlc@market': true },
      disableClaudeAiConnectors: true,
    });
    writeJson(join(claudeDir, '.claude.json'), {});
    const step = loadoutStep(dir, real);
    expect(step.status).toBe('skipped');
    expect(step.reason).toContain('nothing to switch off');
    expect(existsSync(configFile())).toBe(false);
  });

  it('reports a failing set with its reason', () => {
    env.AI_SDLC_HIERARCHY_ROLE = 'executor';
    const step = loadoutStep(dir, real);
    expect(step.status).toBe('skipped');
    expect(step.reason).toContain('an executor session cannot run set');
    expect(step.nextAction).toContain('ai-sdlc setup');
    expect(existsSync(configFile())).toBe(false);
  });

  it.each<[string, LoadoutRunner, string]>([
    [
      'the command is missing',
      () => {
        throw new Error('cli-hierarchy not found');
      },
      'cli-hierarchy not found',
    ],
    ['the command fails', () => ({ stdout: '', stderr: 'boom\n', exitCode: 1 }), 'exit 1: boom'],
    ['the output is unknown', () => ({ stdout: 'hello', exitCode: 0 }), 'did not list'],
    [
      'a role block is incomplete',
      () => ({ stdout: 'operator-dispatch: default (all)\n', exitCode: 0 }),
      'did not list',
    ],
  ])('is skipped and later steps still run when %s', (_name, runLoadout, reason) => {
    const r = runSetup(dir, {
      ...productionSetupAdapters,
      runInit: () => ({ exitCode: 0, output: '' }),
      runCommand: () => ({ stdout: '', exitCode: 1 }),
      runDoctor: () => ({ exitCode: 0, output: '' }),
      runLoadout,
      env: {},
    });
    const step = r.steps.find((s) => s.id === 'loadout')!;
    expect(step.status).toBe('skipped');
    expect(step.reason).toContain(reason);
    expect(r.steps.at(-1)).toMatchObject({ id: 'doctor', status: 'done' });
    expect(renderSetupReport(r).join('\n')).toContain('cli-hierarchy loadout set planner');
  });

  it('runs the installed cli-hierarchy from the project directory', () => {
    vi.stubEnv('CLAUDE_CONFIG_DIR', claudeDir);
    vi.stubEnv('HOME', base);
    const r = productionSetupAdapters.runLoadout(dir, ['loadout']);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain('other@market=on');
  });

  it('finds the bin beside the resolved package and says when it is not there', () => {
    const at = (root: string) => () =>
      pathToFileURL(join(root, 'dist', 'hierarchy', 'webhook-secret.js')).href;
    expect(cliHierarchyBin(at(join(repoRoot, 'pipeline-cli')))).toBe(bin);
    expect(() => cliHierarchyBin(at(base))).toThrow('cli-hierarchy not found');
  });
});
