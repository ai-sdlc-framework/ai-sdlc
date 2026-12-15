/**
 * `control-service` doctor check (AISDLC-1571, RFC-0066).
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  controlConfigDir,
  controlServicePlistPath,
  registryFilePath,
  serviceStateFilePath,
} from '@ai-sdlc/pipeline-cli/control-registry';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  buildProductionCheckAdapters,
  checkControlService,
  DOCTOR_CHECKS,
} from './doctor-checks.js';

let dir: string;
let home: string;
let project: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'doctor-control-'));
  home = join(dir, 'home');
  project = join(dir, 'project');
  mkdirSync(home);
  mkdirSync(project);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const adapters = (alive: boolean) => ({
  ...buildProductionCheckAdapters(),
  homeDir: () => home,
  env: { HOME: home } as NodeJS.ProcessEnv,
  isPidAlive: () => alive,
});
const configDir = (): string => controlConfigDir({ HOME: home }, home);
const install = (): void => {
  const plist = controlServicePlistPath(home);
  mkdirSync(join(plist, '..'), { recursive: true });
  writeFileSync(plist, '<plist/>');
};
const writeState = (): void => {
  mkdirSync(configDir(), { recursive: true });
  writeFileSync(
    serviceStateFilePath(configDir()),
    JSON.stringify({
      pid: 1,
      port: 47821,
      serviceVersion: '1.0.0',
      contractVersion: '1.6.0',
      startedAt: '2026-12-15T00:00:00Z',
    }),
  );
};
const writeToken = (mode: number): void => {
  mkdirSync(configDir(), { recursive: true });
  writeFileSync(join(configDir(), 'control-service.token'), 'x\n', { mode });
};
const register = (root: string): void => {
  mkdirSync(configDir(), { recursive: true });
  writeFileSync(registryFilePath(configDir()), JSON.stringify({ projects: [{ root }] }));
};

describe('checkControlService', () => {
  it('is registered', () => {
    expect(DOCTOR_CHECKS.some((c) => c.id === 'control-service')).toBe(true);
  });

  it('reports nothing as a failure when the job is not installed', () => {
    const r = checkControlService({ projectDir: project, adapters: adapters(false) });
    expect(r).toHaveLength(1);
    expect(r[0]?.severity).toBe('pass');
    expect(r[0]?.title).toContain('not installed');
  });

  it('passes when installed, answering, token 0600 and the project registered', () => {
    install();
    writeState();
    writeToken(0o600);
    register(project);
    const r = checkControlService({ projectDir: join(project), adapters: adapters(true) });
    expect(r).toHaveLength(1);
    expect(r[0]?.severity).toBe('pass');
  });

  it('warns when installed and not answering', () => {
    install();
    writeState();
    writeToken(0o600);
    register(project);
    const r = checkControlService({ projectDir: project, adapters: adapters(false) });
    expect(r.map((x) => x.severity)).toEqual(['warn']);
    expect(r[0]?.title).toContain('not answering');
  });

  it('warns when there is no state file at all', () => {
    install();
    writeToken(0o600);
    register(project);
    const r = checkControlService({ projectDir: project, adapters: adapters(true) });
    expect(r[0]?.title).toContain('not answering');
  });

  it('warns about a token file with a wrong mode', () => {
    install();
    writeState();
    writeToken(0o644);
    register(project);
    const r = checkControlService({ projectDir: project, adapters: adapters(true) });
    expect(r).toHaveLength(1);
    expect(r[0]?.severity).toBe('warn');
    expect(r[0]?.title).toContain('mode 644');
    expect(r[0]?.remediation).toContain('chmod 600');
  });

  it('warns about a missing token file', () => {
    install();
    writeState();
    register(project);
    const r = checkControlService({ projectDir: project, adapters: adapters(true) });
    expect(r[0]?.title).toContain('missing');
  });

  it('warns when the project is not registered, and accepts a subdirectory of a registered root', () => {
    install();
    writeState();
    writeToken(0o600);
    const r = checkControlService({ projectDir: project, adapters: adapters(true) });
    expect(r[0]?.severity).toBe('warn');
    expect(r[0]?.title).toContain('not registered');
    register(project);
    const sub = join(project, 'sub');
    mkdirSync(sub);
    expect(checkControlService({ projectDir: sub, adapters: adapters(true) })[0]?.severity).toBe(
      'pass',
    );
  });

  it('treats a missing isPidAlive adapter as not answering', () => {
    install();
    writeState();
    writeToken(0o600);
    register(project);
    const a = { ...adapters(true), isPidAlive: undefined };
    expect(checkControlService({ projectDir: project, adapters: a })[0]?.title).toContain(
      'not answering',
    );
  });
});
