/**
 * Run with: node --test scripts/check-npm-trusted-publishers.test.mjs
 */

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishablePackages, run } from './check-npm-trusted-publishers.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-npm-trusted-publishers.mjs');
const ISSUER = 'https://issuer.test/token?api-version=2.0';
const EXCHANGE = 'https://registry.npmjs.org/-/npm/v1/oidc/token/exchange/package/';
const ENV = {
  ACTIONS_ID_TOKEN_REQUEST_URL: ISSUER,
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fake-request-token',
};

const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

/** A temp workspace: `{ dir: manifest }`. */
function workspace(packages) {
  const root = mkdtempSync(join(tmpdir(), 'npm-trust-'));
  roots.push(root);
  const list = Object.keys(packages).map((d) => `  - ${d}`);
  writeFileSync(join(root, 'pnpm-workspace.yaml'), `packages:\n${list.join('\n')}\n`);
  for (const [dir, manifest] of Object.entries(packages)) {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, 'package.json'), JSON.stringify(manifest));
  }
  return root;
}

const three = () => workspace({ a: { name: '@x/a' }, b: { name: '@x/b' }, c: { name: '@x/c' } });

const reply = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

/**
 * Fake token issuer and registry. `registry(name)` and `issuer()` return a
 * Response or throw.
 */
async function check(
  root,
  { registry = () => reply(201, { token: 'fake-npm-token' }), issuer } = {},
) {
  const requests = [];
  const lines = [];
  let minted = 0;
  const fetchImpl = async (url, init) => {
    requests.push({ url, ...init });
    if (url.startsWith('https://issuer.test/')) {
      return issuer ? issuer() : reply(200, { value: `fake-oidc-token-${++minted}` });
    }
    assert.ok(url.startsWith(EXCHANGE), `unexpected request: ${url}`);
    return registry(decodeURIComponent(url.slice(EXCHANGE.length)));
  };
  const code = await run({ root, env: ENV, fetchImpl, log: (l) => lines.push(l) });
  return { code, lines, out: lines.join('\n'), requests };
}

describe('publishablePackages (AISDLC-1702)', () => {
  it('leaves out a private package and includes a newly public one', () => {
    const root = workspace({ a: { name: '@x/a' }, b: { name: '@x/b', private: true } });
    assert.deepEqual(publishablePackages(root), ['@x/a']);
    writeFileSync(join(root, 'b', 'package.json'), JSON.stringify({ name: '@x/b' }));
    assert.deepEqual(publishablePackages(root), ['@x/a', '@x/b']);
  });

  it('refuses a workspace entry without a package.json', () => {
    const root = workspace({ a: { name: '@x/a' } });
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - a\n  - gone\n');
    assert.throws(() => publishablePackages(root), /gone has no package\.json/);
  });
});

describe('npm trusted publisher check (AISDLC-1702)', () => {
  it('passes when every package is accepted', async () => {
    const { code, out } = await check(three());
    assert.equal(code, 0);
    assert.match(out, /3 packages: 0 rejected, 0 unchecked/);
    assert.doesNotMatch(out, /::error::|::warning::/);
  });

  it('names both rejected packages with the fix in one run', async () => {
    const { code, lines, out } = await check(three(), {
      registry: (name) =>
        name === '@x/b' ? reply(201, { token: 't' }) : reply(name === '@x/a' ? 404 : 401, {}),
    });
    assert.equal(code, 1);
    for (const name of ['@x/a', '@x/c']) {
      const error = lines.find((l) => l.startsWith(`::error::${name}:`));
      assert.ok(error, `no error line for ${name}`);
      assert.match(error, /Fix: .*trusted publisher.*release\.yml.*2 days/);
      assert.ok(error.includes(`https://www.npmjs.com/package/${name}/access`));
    }
    assert.match(out, /rejected: @x\/a, @x\/c$/m);
    assert.doesNotMatch(out, /::error::@x\/b/);
  });

  const transient = {
    429: () => reply(429, {}),
    503: () => reply(503),
    'a redirect': () => reply(302),
    'a network error': () => {
      throw new TypeError('fetch failed');
    },
  };
  for (const [label, respond] of Object.entries(transient)) {
    for (const side of ['registry', 'issuer']) {
      // A redirect from the issuer is a broken setup, not an outage.
      if (side === 'issuer' && label === 'a redirect') continue;
      it(`warns and exits 0 on ${label} from the ${side}`, async () => {
        const { code, out } = await check(three(), { [side]: respond });
        assert.equal(code, 0);
        assert.match(out, /::warning::@x\/a: could not check/);
        assert.match(out, /3 unchecked/);
        assert.doesNotMatch(out, /::error::/);
      });
    }
  }

  it('fails when the issuer refuses or returns no token', async () => {
    for (const issuer of [() => reply(403, {}), () => reply(200, {})]) {
      const { code, out, requests } = await check(three(), { issuer });
      assert.equal(code, 1);
      assert.match(out, /::error::@x\/a: OIDC token request/);
      assert.ok(requests.every((r) => r.url.startsWith('https://issuer.test/')));
    }
  });

  it('fails without the OIDC variables or without a publishable package', async () => {
    const lines = [];
    const log = (l) => lines.push(l);
    assert.equal(await run({ root: three(), env: {}, log }), 1);
    const empty = workspace({ a: { name: '@x/a', private: true } });
    assert.equal(await run({ root: empty, env: ENV, log }), 1);
    assert.match(lines.join('\n'), /id-token: write[\s\S]*No publishable package/);
  });

  it('runs as a command and exits 1 without the OIDC variables', () => {
    const env = { ...process.env };
    delete env.ACTIONS_ID_TOKEN_REQUEST_URL;
    delete env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
    const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf-8', env });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /id-token: write/);
  });
});

describe('npm trusted publisher check: secrets and requests (AISDLC-1702)', () => {
  it('prints no token outside the mask command, even one the registry echoes', async () => {
    const { lines } = await check(three(), {
      registry: (name) =>
        name === '@x/a'
          ? reply(201, { token: 'fake-npm-token' })
          : reply(404, { message: `bad fake-oidc-token-${name === '@x/b' ? 2 : 3}\n::error::x` }),
    });
    const masked = lines.filter((l) => l.startsWith('::add-mask::'));
    assert.ok(masked.includes('::add-mask::fake-npm-token'));
    assert.ok(masked.includes('::add-mask::fake-oidc-token-1'));
    const rest = lines.filter((l) => !l.startsWith('::add-mask::'));
    assert.ok(!rest.some((l) => l.includes('fake-npm-token') || l.includes('fake-request-token')));
    assert.ok(!rest.some((l) => l.startsWith('::error::x') || l.includes('\n')));
    assert.ok(!rest.some((l) => l.includes('fake-oidc-token')));
    assert.match(rest.join('\n'), /bad \*\*\* ::error::x/);
  });

  it('sends only the token request and the exchange', async () => {
    const { requests } = await check(three());
    assert.equal(requests.length, 6);
    requests.forEach((r, i) => {
      assert.equal(r.redirect, 'manual');
      if (i % 2 === 0) {
        const url = new URL(r.url);
        assert.equal(url.origin + url.pathname, 'https://issuer.test/token');
        assert.equal(url.searchParams.get('audience'), 'npm:registry.npmjs.org');
        assert.equal(r.method, undefined);
        assert.equal(r.headers.authorization, 'Bearer fake-request-token');
      } else {
        assert.equal(r.method, 'POST');
        assert.equal(r.body, undefined);
        assert.equal(r.url, `${EXCHANGE}@x%2f${'abc'[(i - 1) / 2]}`);
        assert.equal(r.headers.authorization, `Bearer fake-oidc-token-${(i + 1) / 2}`);
      }
    });
  });
});
