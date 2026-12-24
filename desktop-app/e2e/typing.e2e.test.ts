/**
 * A click, then typing, reaches the session (AISDLC-1706): the built page in WebKit, a real control
 * service and a real tmux session on a private socket. The Tauri core is stood in for: a second
 * page is the terminal window, and closing it raises the event the core raises.
 *
 * NOT covered: anything native. No window is activated, deactivated or covered, so the first click
 * on an inactive macOS window and WKWebView's throttling of a hidden window are not tested. "The
 * window loses and regains focus" is the page's events only.
 */
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, type Browser, type BrowserContext, type Page } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { received } from '../scripts/focus-check-report.mjs';
import { PROJECT, SESSION, startSandbox } from '../scripts/typing-sandbox.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
};

let sandbox: Awaited<ReturnType<typeof startSandbox>>;
let out = '';
let server: Server;
let origin = '';
let browser: Browser;
let context: BrowserContext;
let main: Page;
let popup: Page | null = null;
const records: string[] = [];
const errors: string[] = [];

/** The part of the Tauri core the two pages call. */
async function invoke(page: Page, command: string, args: Record<string, unknown>) {
  if (command === 'read_token') return sandbox.service.token;
  if (command === 'plugin:log|log') records.push(String(args.message));
  else if (command === 'plugin:webview|create_webview_window') {
    const { url } = args.options as { url: string };
    popup = await open(`${origin}/${url}`);
  } else if (command === 'plugin:window|close' && page === popup) {
    popup = null;
    // After the answer: the page that asked is the one that goes.
    setTimeout(() => {
      void page
        .close()
        .then(() =>
          main.evaluate(() => window.dispatchEvent(new Event('ai-sdlc-terminal-closed'))),
        );
    });
  }
  return null;
}

async function open(url: string): Promise<Page> {
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  return page;
}

beforeAll(async () => {
  sandbox = await startSandbox();
  out = await mkdtemp(join(tmpdir(), 'typing-e2e-'));
  await build({ root: ROOT, logLevel: 'silent', build: { outDir: out, emptyOutDir: true } });
  server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    const file = join(out, path === '/' ? 'index.html' : path);
    readFile(file).then(
      (body) => {
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
        res.end(body);
      },
      () => res.writeHead(404).end(),
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  browser = await webkit.launch();
  context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  await context.exposeBinding('__core', ({ page }, command: string, args) =>
    invoke(page, command, args),
  );
  await context.addInitScript((port) => {
    const w = window as unknown as Record<string, unknown>;
    const label = new URLSearchParams(location.search).get('window') ?? 'main';
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label } },
      transformCallback: () => 0,
      invoke: (command: string, args: unknown) =>
        (w.__core as (c: string, a: unknown) => Promise<unknown>)(command, args ?? {}),
    };
    // The app connects to a fixed port; here every socket goes to the sandbox's service only.
    const Real = WebSocket;
    w.WebSocket = class extends Real {
      constructor(url: string, protocols?: string[]) {
        const to = new URL(url);
        to.port = String(port);
        super(to.href, protocols);
      }
    };
  }, sandbox.service.address.port);
  main = await open(origin);
});

afterAll(async () => {
  await browser?.close();
  server?.close();
  await sandbox?.close();
  if (out) await rm(out, { recursive: true, force: true });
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

  it('in the popped-out window, also after it lost and regained focus', async () => {
    await button(main, `Pop out the terminal for ${SESSION}`).click();
    await main.getByText('Open in its own window').waitFor();
    await expect.poll(() => popup !== null).toBe(true);
    await popup!.getByRole('main', { name: `Terminal for ${SESSION}` }).waitFor();
    const first = await typed(popup!);
    await loseAndRegainFocus(popup!);
    const second = await typed(popup!);
    const own = records.filter((r) => r.startsWith('terminal-diag window=terminal '));
    expect(own.some((r) => r.includes(' mousedown '))).toBe(true);
    expect(records.join('\n')).not.toContain(first);
    expect(records.join('\n')).not.toContain(second);
  });

  it('in the pane after "Bring back"', async () => {
    await button(main, 'Bring back').click();
    await attached();
    await typed(main);
    await expect.poll(() => popup).toBe(null);
    expect(errors).toEqual([]);
  });
});
