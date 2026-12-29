/**
 * A click, then typing, reaches the session (AISDLC-1706): the built page in WebKit, a real control
 * service and a real tmux session on a private socket. The Tauri core is stood in for.
 *
 * NOT covered: anything native. No window is activated, deactivated or covered, so the first click
 * on an inactive macOS window and WKWebView's throttling of a hidden window are not tested. "The
 * window loses and regains focus" is the page's events only.
 */
import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { received } from '../scripts/focus-check-report.mjs';
import { PROJECT, SESSION } from '../scripts/typing-sandbox.mjs';
import { startApp, type App } from './__test-helpers/app.js';

let app: App;
let sandbox: App['sandbox'];
let main: Page;

beforeAll(async () => {
  app = await startApp({ width: 1600, height: 1000 });
  ({ sandbox, page: main } = app);
});

afterAll(async () => {
  await app?.close();
});

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
const attachButton = () => button(main, `Attach ${SESSION}`);
const pane = () => main.locator(`section[aria-label="Terminal for ${SESSION}"]`);
const attached = () => pane().getByText('attached', { exact: true }).waitFor();
const view = async (name: string) => main.locator('[data-nav]', { hasText: name }).first().click();

let markers = 0;
/** Clicks the terminal of `page`, types a new marker and reads it back from the session. */
async function typed(page: Page): Promise<string> {
  const marker = `marker-${++markers}-end`;
  await page.locator('[data-terminal]').click();
  await page.keyboard.type(`${marker}\n`);
  await expect.poll(() => received(sandbox.screen(), marker), { timeout: 15_000 }).toBe(true);
  // What was typed is visible too, on its own line.
  expect(sandbox.screen().split('\n')).toContainEqual(marker);
  return marker;
}

/** What the page sees when its window stops being the key window and becomes it again. */
const loseAndRegainFocus = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new FocusEvent('blur'));
    (document.activeElement as HTMLElement | null)?.blur();
    window.dispatchEvent(new FocusEvent('focus'));
  });

describe('a click then typing reaches the session', () => {
  it('in the pane after the first attach', async () => {
    await button(main, new RegExp(PROJECT)).first().click();
    await view('Sessions');
    expect(sandbox.attached()).toBe(false);
    await attachButton().click();
    await attached();
    await expect.poll(() => sandbox.attached()).toBe(true);
    await typed(main);
  });

  it('after close and attach again from the table', async () => {
    await button(main, `Close terminal for ${SESSION}`).click();
    await pane().waitFor({ state: 'detached' });
    await attachButton().click();
    await attached();
    await typed(main);
  });

  it('after "Attach again"', async () => {
    expect(sandbox.tmux('detach-client', '-s', `=${SESSION}`).status).toBe(0);
    await button(main, 'Attach again').click();
    await attached();
    await typed(main);
  });

  it('after a view switch and back', async () => {
    await view('Settings');
    await pane().waitFor({ state: 'detached' });
    await view('Sessions');
    await attached();
    await typed(main);
  });

  it('after the window lost and regained focus', async () => {
    await loseAndRegainFocus(main);
    await typed(main);
  });

  it('left the pointer and focus records, and no page error', () => {
    expect(app.records.some((r) => r.startsWith('terminal-diag mousedown '))).toBe(true);
    expect(app.errors).toEqual([]);
  });
});
