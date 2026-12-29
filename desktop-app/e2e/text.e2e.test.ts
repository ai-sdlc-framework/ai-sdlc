/**
 * Text that has to stay readable (AISDLC-1899), measured in WebKit: a title with no place to break
 * wraps, and the "Re-verify." label of a knowledge entry stays on one line.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locator, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROJECT } from '../scripts/typing-sandbox.mjs';
import { startApp, type App } from './__test-helpers/app.js';

const UNBROKEN = 'unbroken'.repeat(25);
const REPO = fileURLToPath(new URL('../..', import.meta.url));

let app: App;
let main: Page;

async function file(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

beforeAll(async () => {
  app = await startApp({ width: 1440, height: 900 });
  main = app.page;
  const root = join(app.sandbox.dir, PROJECT);
  const decision = {
    eventVersion: 'v1',
    type: 'decision-opened',
    ts: new Date(Date.now() - 3_600_000).toISOString(),
    by: 'text-check',
    decisionId: 'DEC-0001',
    source: 'ad-hoc',
    scope: 'task:AISDLC-1',
    summary: UNBROKEN,
    body: 'A body.',
    options: [
      { id: 'opt-a', description: 'first' },
      { id: 'opt-b', description: 'second' },
    ],
    reversible: true,
  };
  await file(join(root, '.ai-sdlc', '_decisions', 'events.jsonl'), `${JSON.stringify(decision)}\n`);
  const value = 'A fact.';
  const entry = {
    id: 'n1',
    trunk: 'systems',
    type: 'fact',
    value,
    confidence: 0.7,
    authority: 'inferred',
    scope: 'internal',
    source: 'src/a.ts',
    observed: '2026-10-09',
    decay: 'durable',
    reverify: 'Read the source again and compare it with what this entry says. '.repeat(8),
    relations: [],
    contentHash: createHash('sha256').update(value).digest('hex'),
  };
  await file(
    join(root, '.ai-sdlc', 'knowledge', 'systems', 'n1.md'),
    `---\n${JSON.stringify(entry)}\n---\n\n`,
  );
  const built = spawnSync('node', [join(REPO, 'pipeline-cli/bin/cli-context.mjs'), 'index'], {
    cwd: root,
    encoding: 'utf8',
  });
  if (built.status !== 0) throw new Error(`knowledge index: ${built.stdout}${built.stderr}`);
  await main.reload();
});

afterAll(async () => {
  await app?.close();
});

/** How far the content of the element and of each box around it is wider than the box. */
const sideways = (of: Locator) =>
  of.evaluate((el) => {
    let most = 0;
    for (let a: Element | null = el; a; a = a.parentElement) {
      most = Math.max(most, a.scrollWidth - a.clientWidth);
    }
    return most;
  });
/** The element's right edge stays inside the window, and its text takes more than one line. */
const wraps = (of: Locator) =>
  of.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const lines = [...range.getClientRects()];
    return lines.length > 1 && lines.every((r) => r.right <= window.innerWidth);
  });

describe('text at 1440x900', () => {
  it('wraps a 200 character title under Waiting for you', async () => {
    await main.getByRole('button', { name: /^Waiting for you/ }).click();
    const title = main.getByRole('list', { name: 'Waiting for you' }).getByText(UNBROKEN);
    await title.waitFor();
    expect(await wraps(title)).toBe(true);
    expect(await sideways(title.locator('xpath=..'))).toBeLessThanOrEqual(1);
  });

  it('wraps a 200 character title in the decision heading', async () => {
    await main.getByRole('button', { name: 'Open DEC-0001' }).click();
    const heading = main.getByRole('heading', { level: 2, name: UNBROKEN });
    await heading.waitFor();
    await main.getByRole('region', { name: 'Body of DEC-0001' }).waitFor();
    expect(await wraps(heading)).toBe(true);
    expect(await sideways(heading)).toBeLessThanOrEqual(1);
  });

  it('keeps the "Re-verify." label of a knowledge entry on one line', async () => {
    await main.locator('[data-nav]', { hasText: 'Knowledge' }).first().click();
    for (const name of [/^Systems/, /^fact/, /^n1/]) {
      await main.getByRole('button', { name }).first().click();
    }
    const label = main.getByTestId('reverify-note').locator('strong');
    await label.waitFor();
    expect(await label.evaluate((el) => el.getClientRects().length)).toBe(1);
    const box = (await label.boundingBox())!;
    const lineHeight = await label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize) * 2);
    expect(box.height).toBeLessThan(lineHeight);
  });
});
