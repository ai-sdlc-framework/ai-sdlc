/** Panes at their narrowest and in a small window (AISDLC-1897), on the seeded data. */
import { appendFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROJECT } from '../scripts/typing-sandbox.mjs';
import { startApp, type App } from './__test-helpers/app.js';
import { settled } from './__test-helpers/layout.js';
import { seed } from './__test-helpers/seed.js';

/** Words of up to 12 characters, among them some that are long for a narrow column. */
const TITLE = 'Coordination dependencies architecture verification of the dispatching';

let app: App;
let page: Page;

beforeAll(async () => {
  app = await startApp({ width: 1440, height: 900 });
  page = app.page;
  await seed(app.sandbox);
  const root = join(app.sandbox.dir, PROJECT);
  await appendFile(
    join(root, '.ai-sdlc', '_decisions', 'events.jsonl'),
    `${JSON.stringify({
      eventVersion: 'v1',
      type: 'decision-opened',
      ts: new Date().toISOString(),
      by: 'narrow-check',
      decisionId: 'DEC-0004',
      source: 'ad-hoc',
      scope: 'task:AISDLC-1',
      summary: TITLE,
      options: [
        { id: 'opt-a', description: 'one' },
        { id: 'opt-b', description: 'two' },
      ],
      reversible: true,
    })}\n`,
  );
  await writeFile(
    join(root, 'spec', 'rfcs', 'RFC-0002-narrow.md'),
    `---\nid: RFC-0002\ntitle: ${TITLE}\nlifecycle: Draft\n---\n\n# RFC-0002\n`,
  );
  await page.reload();
  await page
    .getByRole('button', { name: new RegExp(`^${PROJECT}`) })
    .first()
    .click();
});

afterAll(async () => {
  await app?.close();
});

async function open(entry: string): Promise<void> {
  await page
    .locator(`[aria-label="Menu of ${PROJECT}"] > ul > li > button > span:first-child`)
    .getByText(entry, { exact: true })
    .click();
  await settled(page);
}

async function narrowest(name: string): Promise<void> {
  const divider = page.getByRole('separator', { name });
  await divider.focus();
  for (let i = 0; i < 80; i++) await divider.press('ArrowLeft');
  expect(await divider.getAttribute('aria-valuenow')).toBe('240');
  await settled(page);
}

/** The words of up to 12 characters drawn on two lines, and the titles cut off. */
const broken = (selector: string) =>
  page.locator(selector).evaluateAll((titles) => {
    const bad: string[] = [];
    for (const title of titles) {
      if (title.scrollWidth > title.clientWidth + 1) bad.push(`cut: ${title.textContent}`);
      const node = title.firstChild!;
      for (const m of node.textContent!.matchAll(/\S+/g)) {
        if (m[0].length > 12) continue;
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1)
          bad.push(m[0]);
      }
    }
    return { titles: titles.length, bad };
  });

describe('narrow panes', () => {
  it('breaks no short word of a decision title in the narrowest list', async () => {
    await open('Decisions');
    // With a decision open the list has a neighbour, so there is a divider.
    await page.getByRole('list', { name: 'Open decisions list' }).locator('button').first().click();
    await narrowest('Width of the decision list');
    const seen = await broken('[aria-label="Open decisions list"] button > span:nth-child(2)');
    expect(seen.titles).toBeGreaterThan(0);
    // A title with no short word to offer may be cut at its edge; only words count here.
    expect(seen.bad.filter((w) => !w.startsWith('cut:'))).toEqual([]);
  });

  it('shows the plan titles whole in the narrowest list', async () => {
    await open('Plans');
    await narrowest('Width of the plan list');
    const seen = await broken('[aria-label="RFCs"] button > span:nth-child(2)');
    expect(seen.titles).toBeGreaterThan(1);
    expect(seen.bad).toEqual([]);
  });

  it('keeps the heading of a selected task inside a 1000x700 window', async () => {
    await page.setViewportSize({ width: 1000, height: 700 });
    await open('Tasks');
    for (const id of ['AISDLC-4', 'AISDLC-1']) {
      await page.getByRole('button', { name: new RegExp(`^${id}:`) }).click();
      await settled(page);
      const heading = page
        .getByRole('complementary', { name: 'Detail' })
        .getByRole('heading', { name: id, exact: true });
      const box = (await heading.boundingBox())!;
      expect(box.y, id).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, id).toBeLessThanOrEqual(700);
    }
    expect(app.errors).toEqual([]);
  });
});
