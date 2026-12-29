/**
 * The built page in WebKit against a real control service and the sandbox of
 * `scripts/typing-sandbox.mjs`. The Tauri core is stood in for.
 */
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { startSandbox } from '../../scripts/typing-sandbox.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
};

export interface App {
  sandbox: Awaited<ReturnType<typeof startSandbox>>;
  page: Page;
  /** What the page sent to the log plugin. */
  records: string[];
  errors: string[];
  close: () => Promise<void>;
}

/** Builds the page, serves it and opens it in a window of the given size. */
export async function startApp(viewport: { width: number; height: number }): Promise<App> {
  const records: string[] = [];
  const errors: string[] = [];
  const sandbox = await startSandbox();
  let out = '';
  let server: Server | undefined;
  let browser: Browser | undefined;
  const close = async () => {
    await browser?.close();
    server?.close();
    await sandbox.close();
    if (out) await rm(out, { recursive: true, force: true });
  };

  /** The part of the Tauri core the page calls. */
  const invoke = (command: string, args: Record<string, unknown>) => {
    if (command === 'read_token') return sandbox.service.token;
    if (command === 'plugin:log|log') records.push(String(args.message));
    return null;
  };

  try {
    out = await mkdtemp(join(tmpdir(), 'desktop-e2e-'));
    await build({ root: ROOT, logLevel: 'silent', build: { outDir: out, emptyOutDir: true } });
    server = createServer((req, res) => {
      const path = new URL(req.url!, 'http://x').pathname;
      const file = join(out, path === '/' ? 'index.html' : path);
      readFile(file).then(
        (body) => {
          res.writeHead(200, {
            'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
          });
          res.end(body);
        },
        () => res.writeHead(404).end(),
      );
    });
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    browser = await webkit.launch();
    const context = await browser.newContext({ viewport });
    await context.exposeBinding('__core', (_source, command: string, args) =>
      invoke(command, args),
    );
    await context.addInitScript((port) => {
      const w = window as unknown as Record<string, unknown>;
      const label = 'main';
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
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(origin);
    return { sandbox, page, records, errors, close };
  } catch (e) {
    await close();
    throw e;
  }
}
