/**
 * The layout of the Plans view (AISDLC-1853), measured in WebKit: task rows stay in their box, the
 * split is draggable and remembered, and the reader uses its column.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROJECT } from '../scripts/typing-sandbox.mjs';
import { startApp, type App } from './__test-helpers/app.js';

/** 150 characters: one title of words and one that offers no place to break. */
const TITLES = [
  'a very long task title that goes on '.repeat(5).slice(0, 150),
  'unbroken'.repeat(19).slice(0, 150),
];
const PARAGRAPH = 'This paragraph is long enough to need several lines. '.repeat(20);

let app: App;
let main: Page;

beforeAll(async () => {
  app = await startApp({ width: 1920, height: 1000 });
  main = app.page;
  const root = join(app.sandbox.dir, PROJECT);
  const rfcs = join(root, 'spec', 'rfcs');
  const tasks = join(root, 'backlog', 'tasks');
  await mkdir(rfcs, { recursive: true });
  await mkdir(tasks, { recursive: true });
  await writeFile(
    join(rfcs, 'RFC-0001-layout.md'),
    `---\nid: RFC-0001\ntitle: Layout\nlifecycle: Draft\n---\n\n# RFC-0001 Layout\n\n## Summary\n\n${PARAGRAPH}\n`,
  );
  for (const [i, title] of TITLES.entries()) {
    const id = `AISDLC-${i + 1}`;
    await writeFile(
      join(tasks, `${id.toLowerCase()} - long.md`),
      `---\nid: ${id}\ntitle: ${title}\nstatus: To Do\nlabels:\n  - rfc-0001\n---\n`,
    );
  }
  await main
    .getByRole('button', { name: new RegExp(PROJECT) })
    .first()
    .click();
  await main.locator('[data-nav]', { hasText: 'Plans' }).first().click();
  await planRow().click();
  await main.getByRole('list', { name: 'Tasks' }).waitFor();
});

afterAll(async () => {
  await app?.close();
});

const planRow = () => main.getByRole('list', { name: 'RFCs' }).getByRole('button').first();
const splitter = () => main.getByRole('separator', { name: 'Width of the plan list' });
const listWidth = async () =>
  (await main.getByRole('region', { name: 'Plan list' }).boundingBox())!.width;

/** Every task row, title and badge that leaves the task list box, and the sideways overflow. */
const overflow = () =>
  main.getByRole('list', { name: 'Tasks' }).evaluate((list) => {
    const box = list.getBoundingClientRect();
    const parts = [...list.querySelectorAll('button, button > span, [data-status]')];
    const content = document.getElementById('content')!;
    return {
      parts: parts.length,
      outside: parts
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.left < box.left - 0.5 || r.right > box.right + 0.5;
        })
        .map((el) => el.textContent),
      // A title that only overflows its own element is outside too.
      clipped: parts.filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0)
        .length,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      content: content.scrollWidth - content.clientWidth,
      listRight: box.right - window.innerWidth,
    };
  });

describe('the Plans view', () => {
  it.each([1200, 1440, 1920])('keeps task rows in their box at %i pixels', async (width) => {
    await main.setViewportSize({ width, height: 1000 });
    const seen = await overflow();
    expect(seen.parts).toBeGreaterThanOrEqual(TITLES.length * 3);
    expect(seen.outside).toEqual([]);
    expect(seen.clipped).toBe(0);
    expect(seen.page).toBe(0);
    expect(seen.content).toBe(0);
    expect(seen.listRight).toBeLessThanOrEqual(0);
  });

  it('moves the splitter by drag and arrow keys, and remembers it over a reload', async () => {
    await main.setViewportSize({ width: 1920, height: 1000 });
    const before = await listWidth();
    const box = (await splitter().boundingBox())!;
    await main.mouse.move(box.x + box.width / 2, box.y + 20);
    await main.mouse.down();
    await main.mouse.move(box.x - 150, box.y + 20, { steps: 5 });
    await main.mouse.up();
    const dragged = await listWidth();
    expect(dragged).toBeLessThan(before - 100);

    await splitter().focus();
    await main.keyboard.press('ArrowRight');
    await expect.poll(listWidth).toBeGreaterThan(dragged + 10);
    const stepped = await listWidth();
    await main.keyboard.press('ArrowLeft');
    await expect.poll(listWidth).toBeLessThan(stepped - 10);
    const set = await listWidth();

    await main.reload();
    await main
      .getByRole('button', { name: new RegExp(PROJECT) })
      .first()
      .click();
    await main.locator('[data-nav]', { hasText: 'Plans' }).first().click();
    await planRow().waitFor();
    expect(Math.abs((await listWidth()) - set)).toBeLessThan(1);
  });

  it('fills the reader column with a long paragraph at 1920 pixels', async () => {
    await planRow().click();
    await main.getByRole('button', { name: 'Read the full plan' }).click();
    const text = main.getByRole('region', { name: 'Text of RFC-0001' });
    await text.locator('p').first().waitFor();
    const widths = await text.evaluate((el) => {
      const style = getComputedStyle(el);
      return {
        column: el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        paragraph: el.querySelector('p')!.getBoundingClientRect().width,
      };
    });
    expect(widths.column).toBeGreaterThan(1000);
    expect(Math.abs(widths.column - widths.paragraph)).toBeLessThan(2);
    expect(app.errors).toEqual([]);
  });
});
