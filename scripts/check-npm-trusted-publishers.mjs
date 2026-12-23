#!/usr/bin/env node
/**
 * check-npm-trusted-publishers.mjs — ask npm whether it accepts this workflow
 * as a trusted publisher of every publishable package, without publishing
 * (AISDLC-1702).
 *
 * For each package: request a GitHub OIDC token, then POST it to npm's token
 * exchange, which is the first of the two requests `npm publish` makes. No
 * other request is sent. npm matches the workflow file name, so this only
 * means something when run from release.yml.
 *
 * A successful exchange shows that npm accepts this workflow for the package;
 * it does not prove that the later publish succeeds. npm does not document
 * which status means "no matching trusted publisher", so every 4xx other than
 * 408 and 429 counts as a rejection.
 *
 * Exit code: 0 when nothing was rejected (429, 408, 5xx and network errors only
 * warn, so an npm outage does not block a release), 1 on a rejection or a
 * broken setup.
 *
 * No dependencies: the job that runs this does not install any.
 */

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWorkspacePackages } from './check-publishable-package-configs.mjs';

const REGISTRY = 'https://registry.npmjs.org';
const AUDIENCE = 'npm:registry.npmjs.org';
const TIMEOUT_MS = 30_000;

const fix = (name) =>
  `Fix: on https://www.npmjs.com/package/${name}/access add a GitHub Actions trusted publisher ` +
  '(repository ai-sdlc-framework/ai-sdlc, workflow release.yml, no environment). ' +
  'A new publisher expires unless its first publish succeeds within 2 days.';

/** Names of the workspace packages `pnpm -r publish` would publish. */
export function publishablePackages(root) {
  const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf-8');
  const names = [];
  for (const dir of parseWorkspacePackages(workspace)) {
    const manifest = join(root, dir, 'package.json');
    // An entry this cannot read must not silently drop a package from the check.
    if (!existsSync(manifest)) throw new Error(`workspace entry ${dir} has no package.json`);
    const pkg = JSON.parse(readFileSync(manifest, 'utf-8'));
    if (pkg.private !== true) names.push(pkg.name);
  }
  return names.sort();
}

const isTransient = (status) => status === 408 || status === 429 || status >= 500;

/** One request; redirects are not followed, so nothing else is ever sent. */
async function send(fetchImpl, url, init) {
  const res = await fetchImpl(url, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    // Not JSON (an outage page, an empty body): the status decides.
  }
  return { status: res.status, body };
}

/** Server text on one line, with the OIDC token removed: it cannot start a workflow command. */
function detail(body, secret) {
  const message = body?.message ?? body?.error;
  if (typeof message !== 'string') return '';
  return `: ${message.replaceAll(secret, '***').replace(/\s+/g, ' ').slice(0, 300)}`;
}

async function checkPackage(name, { env, fetchImpl, log }) {
  const tokenUrl = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  tokenUrl.searchParams.set('audience', AUDIENCE);

  let idToken;
  try {
    const { status, body } = await send(fetchImpl, tokenUrl.href, {
      headers: { authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
    });
    if (isTransient(status)) return { state: 'unknown', why: `OIDC token request: ${status}` };
    idToken = body?.value;
    if (status !== 200 || typeof idToken !== 'string' || !idToken) {
      return { state: 'broken', why: `OIDC token request: ${status}, no token` };
    }
  } catch (err) {
    return { state: 'unknown', why: `OIDC token request: ${err?.name ?? 'network error'}` };
  }
  log(`::add-mask::${idToken}`);

  try {
    const { status, body } = await send(
      fetchImpl,
      `${REGISTRY}/-/npm/v1/oidc/token/exchange/package/${name.replace('/', '%2f')}`,
      { method: 'POST', headers: { authorization: `Bearer ${idToken}` } },
    );
    if (status === 201) {
      if (typeof body?.token === 'string' && body.token) log(`::add-mask::${body.token}`);
      return { state: 'accepted' };
    }
    const why = `token exchange: ${status}${detail(body, idToken)}`;
    const rejected = status >= 400 && !isTransient(status);
    return { state: rejected ? 'rejected' : 'unknown', why };
  } catch (err) {
    return { state: 'unknown', why: `token exchange: ${err?.name ?? 'network error'}` };
  }
}

/** Run the check; returns the exit code. */
export async function run({
  root,
  env = process.env,
  fetchImpl = fetch,
  log = (line) => console.log(line),
}) {
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    log('::error::No GitHub OIDC token request variables: the job needs `id-token: write`.');
    return 1;
  }
  const names = publishablePackages(root);
  if (names.length === 0) {
    log('::error::No publishable package found in the workspace.');
    return 1;
  }

  const rejected = [];
  let failed = false;
  let unknown = 0;
  for (const name of names) {
    const { state, why } = await checkPackage(name, { env, fetchImpl, log });
    if (state === 'accepted') {
      log(`[npm-trust-check] ${name}: accepted`);
    } else if (state === 'unknown') {
      unknown += 1;
      log(`::warning::${name}: could not check the trusted publisher (${why}).`);
    } else if (state === 'broken') {
      failed = true;
      log(`::error::${name}: ${why}`);
    } else {
      rejected.push(name);
      log(`::error::${name}: npm did not accept this workflow (${why}). ${fix(name)}`);
    }
  }

  log(
    `[npm-trust-check] ${names.length} packages: ${rejected.length} rejected, ${unknown} unchecked`,
  );
  if (rejected.length > 0) log(`[npm-trust-check] rejected: ${rejected.join(', ')}`);
  return failed || rejected.length > 0 ? 1 : 0;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  process.exitCode = await run({ root });
}
