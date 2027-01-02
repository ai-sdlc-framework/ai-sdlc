import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CONTRACT_MAJOR, majorOf, type ControlClient } from '@ai-sdlc/control-contract';
import { repoIdFor } from '@ai-sdlc/reference/log';
import { open } from './__test-helpers/client.js';
import { createFixture, removeTmpDirs, tmpDir, type Fixture } from './__test-helpers/fixture.js';
import { at, reply, RUN_ID, toolCall, writeRun } from './__test-helpers/runs.js';
import { startControlService, type ControlService } from './server.js';

const bin = (name: string): string =>
  fileURLToPath(new URL(`../../pipeline-cli/bin/${name}.mjs`, import.meta.url));

const OTHER_RUN = 'b'.repeat(32);
/** Built at run time so that no secret-shaped literal is committed. */
const SECRET = `ghp_${'7'.repeat(36)}`;

let fx: Fixture;
let logDir: string;
let service: ControlService;
let client: ControlClient;
let close: () => void;

beforeAll(async () => {
  fx = createFixture();
  logDir = tmpDir('control-runs-log-');
  vi.stubEnv('HOME', fx.home);
  vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
  vi.stubEnv('AI_SDLC_RUNS_DIR', undefined);
  vi.stubEnv('ARTIFACTS_DIR', undefined);
  vi.stubEnv('AI_SDLC_LOG_DIR', logDir);

  writeRun(fx.home, fx.root, [
    reply(2, `the key is ${SECRET}`),
    ...toolCall(3, 'tool1', { command: `echo ${SECRET}` }, `${SECRET} done`),
  ]);
  writeRun(fx.home, fx.root, [reply(2, 'elsewhere')], {
    runId: OTHER_RUN,
    project: `https://example.com/other/repo#${'f'.repeat(40)}`,
  });
  mkdirSync(logDir, { recursive: true });
  const record = (second: number, msg: string): string =>
    JSON.stringify({
      ts: at(second),
      level: 'info',
      component: 'pipeline-cli',
      msg,
      traceId: RUN_ID,
      project: repoIdFor(fx.root),
    });
  appendFileSync(
    path.join(logDir, 'pipeline-cli-2026-12-30.jsonl'),
    `${[record(30, 'third'), record(10, `first ${SECRET}`), record(20, 'second')].join('\n')}\n`,
  );

  service = await startControlService({
    projectRoot: fx.root,
    port: 0,
    tokenFile: fx.tokenFile,
    home: fx.home,
  });
  const o = await open(service);
  client = o.client;
  close = () => o.ws.close();
  await client.connect();
});

afterAll(async () => {
  close();
  await service.close();
  removeTmpDirs();
  vi.unstubAllEnvs();
});

/** What the CLI prints with `--json`, run in the project as a person runs it. */
function cli(name: 'cli-runs' | 'cli-logs', ...args: string[]): Record<string, unknown> {
  const r = spawnSync(process.execPath, [bin(name), ...args, '--json'], {
    cwd: fx.root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: fx.home, AI_SDLC_LOG_DIR: logDir },
  });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout) as Record<string, unknown>;
}

/** The token figures of `cli-runs` (AISDLC-1907) are not part of the control contract. */
function withoutTokens(printed: unknown): Record<string, unknown> {
  const { tokens, tokensByAgentType: _byType, ...rest } = printed as Record<string, unknown>;
  expect(tokens).toBe('not recorded');
  return rest;
}

describe('the run calls return what the commands print (AC1, AC2)', () => {
  it('runs.list as cli-runs list', async () => {
    const res = await client.call('runs.list', {});
    if (!res.ok) throw new Error(res.reason);
    const printed = cli('cli-runs', 'list');
    expect(res.items).toHaveLength(1);
    expect(res.items).toEqual((printed['runs'] as unknown[]).map(withoutTokens));
    expect(res.recordedSince).toBe(printed['recordedSince']);
    const none = await client.call('runs.list', { task: 'AISDLC-9' });
    expect(none).toMatchObject({ ok: true, items: [], total: 0 });
    const later = await client.call('runs.list', { since: '2027-06-01' });
    expect(later).toMatchObject({ ok: true, items: [] });
    await expect(client.call('runs.list', { since: 'soon' })).resolves.toEqual({
      ok: false,
      reason: 'bad-since',
    });
  });

  it('runs.show as cli-runs show, with the records of cli-logs --trace', async () => {
    const res = await client.call('runs.show', { runId: RUN_ID });
    if (!res.ok) throw new Error(res.reason);
    expect(res.run).toEqual(withoutTokens(cli('cli-runs', 'show', RUN_ID)));
    const records = cli('cli-logs', '--trace', RUN_ID)['records'] as Array<{ msg: string }>;
    expect(records.map((r) => r.msg.split(' ')[0])).toEqual(['first', 'second', 'third']);
    const printed = cli('cli-logs', '--trace', RUN_ID);
    expect(res.logs).toMatchObject({ items: records, cursor: null, total: 3 });
    expect(res.logs.noProject).toBe(printed['noProject']);
    expect(res.logs.skipped).toMatchObject({ malformed: 0, partial: 0 });

    const first = await client.call('runs.show', { runId: RUN_ID, logLimit: 2 });
    if (!first.ok) throw new Error(first.reason);
    const rest = await client.call('runs.show', { runId: RUN_ID, logCursor: first.logs.cursor! });
    if (!rest.ok) throw new Error(rest.reason);
    expect([...first.logs.items, ...rest.logs.items]).toEqual(records);
  });

  it('runs.transcript as cli-runs transcript: a page, one agent, one call', async () => {
    const page = await client.call('runs.transcript', { runId: RUN_ID });
    const { ok, ...body } = page as { ok: boolean };
    expect(ok).toBe(true);
    expect(body).toEqual(cli('cli-runs', 'transcript', RUN_ID));

    const agent = await client.call('runs.transcript', { runId: RUN_ID, agentId: 'dev1' });
    const { ok: agentOk, ...agentBody } = agent as { ok: boolean };
    expect(agentOk).toBe(true);
    expect(agentBody).toEqual(cli('cli-runs', 'transcript', RUN_ID, '--agent', 'dev1'));

    const opened = await client.call('runs.transcript', { runId: RUN_ID, entry: 'tool1' });
    if (!opened.ok || !('call' in opened)) throw new Error('expected a call');
    const { note, ...call } = cli('cli-runs', 'transcript', RUN_ID, '--entry', 'tool1');
    expect(opened.note).toBe(note);
    expect(opened.call).toEqual(call);
    await expect(
      client.call('runs.transcript', { runId: RUN_ID, entry: 'nothing' }),
    ).resolves.toEqual({ ok: false, reason: 'no-such-call' });
  });
});

describe('what is refused (AC3)', () => {
  it.each([
    ['a run of another project', OTHER_RUN, 'not-in-record'],
    ['an unknown run id', 'c'.repeat(32), 'not-in-record'],
    ['a path', '../../etc/passwd', 'not-a-run-id'],
  ])('%s', async (_what, runId, reason) => {
    const refused = { ok: false, reason };
    await expect(client.call('runs.show', { runId })).resolves.toEqual(refused);
    await expect(client.call('runs.transcript', { runId })).resolves.toEqual(refused);
    await expect(client.call('runs.transcript', { runId, entry: 'tool1' })).resolves.toEqual(
      refused,
    );
  });

  it('a path as an agent or call id', async () => {
    for (const extra of [{ agentId: '../x' }, { entry: '/etc/passwd' }]) {
      await expect(
        client.call('runs.transcript', { runId: RUN_ID, ...extra }),
      ).rejects.toMatchObject({ code: 'invalid-params' });
    }
  });
});

describe('access (AC4)', () => {
  /** The status the upgrade is answered with; a call can only follow an upgrade. */
  const status = (headers: Record<string, string>): Promise<number> =>
    new Promise((resolve, reject) => {
      const req = request({
        host: '127.0.0.1',
        port: service.address.port,
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13',
          'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
          ...headers,
        },
      });
      req.on('response', (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('upgrade', (_res, socket) => {
        socket.destroy();
        resolve(101);
      });
      req.on('error', reject);
      req.end();
    });

  it('serves no run call without the token or with a foreign Host header', async () => {
    await expect(open(service, { token: null })).rejects.toThrow(/HTTP 401/);
    const auth = { Authorization: `Bearer ${service.token}` };
    expect(await status({ ...auth, Host: 'evil.example:80' })).toBe(403);
    expect(await status({ Host: `127.0.0.1:${service.address.port}` })).toBe(401);
  });
});

describe('redaction (AC6)', () => {
  it('hides a secret-shaped value of a transcript and of a log record', async () => {
    const responses = [
      await client.call('runs.transcript', { runId: RUN_ID }),
      await client.call('runs.transcript', { runId: RUN_ID, entry: 'tool1' }),
      await client.call('runs.show', { runId: RUN_ID }),
    ];
    for (const res of responses) {
      expect(res.ok).toBe(true);
      expect(JSON.stringify(res)).not.toContain(SECRET);
    }
    expect(JSON.stringify(responses[0])).toContain('the key is');
    expect(JSON.stringify(responses[2])).toContain('first');
  });
});

describe('a client of the previous minor version (AC7)', () => {
  it('connects and reads: the major is the same and only calls were added', async () => {
    const meta = await client.call('meta', {});
    expect(meta.contractVersion).toBe('1.24.0');
    expect(majorOf('1.21.0')).toBe(CONTRACT_MAJOR);
    expect(majorOf(meta.contractVersion)).toBe(majorOf('1.21.0'));
    await expect(client.connect()).resolves.toBeDefined();
    await expect(client.call('rfcs.list', {})).resolves.toBeDefined();
  });
});
