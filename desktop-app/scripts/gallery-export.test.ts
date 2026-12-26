// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportGallery } from './gallery-export.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'desktop-gallery-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const REMOTE_URL = String.raw`(https?:)?\/\/`;
const HTML_CHECKS: [string, RegExp][] = [
  [
    'a link to a remote origin or preconnect',
    /<link\b[^>]*(rel=["'](preconnect|dns-prefetch)|href=["'](https?:)?\/\/)/i,
  ],
  [
    'a remote src, href, action or poster',
    new RegExp(String.raw`\b(src|href|action|poster)=["']${REMOTE_URL}`, 'i'),
  ],
  ['an image, frame, audio or video element', /<(img|iframe|audio|video|source|embed|object)\b/i],
];
const CSS_CHECKS: [string, RegExp][] = [
  ['a css import', /@import\b/],
  ['a css url to a remote origin', new RegExp(String.raw`url\(\s*['"]?${REMOTE_URL}`)],
  ['a font face', /@font-face/],
];
const JS_CHECKS: [string, RegExp][] = [
  [
    'a fetch, socket or beacon to a remote origin',
    /(fetch|WebSocket|XMLHttpRequest|sendBeacon|EventSource)\(["'`]https?:/,
  ],
  ['a dynamic import of a remote module', /import\(["'`]https?:/],
  ['a worker or importScripts of a remote origin', /(importScripts|new Worker)\(["'`]https?:/],
];

function scan(checks: [string, RegExp][], text: string, where: string): string[] {
  return checks.filter(([, re]) => re.test(text)).map(([what]) => `${what} in ${where}`);
}

/** The markup of an HTML file with the inside of its script and style elements emptied. */
function stripInline(text: string): string {
  return text
    .replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/g, '$1$2')
    .replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/g, '$1$2');
}

/** What would make a page fetch from, or talk to, another origin. */
function remoteLoads(file: string, text: string): string[] {
  if (file.endsWith('.js')) return scan(JS_CHECKS, text, file);
  if (file.endsWith('.css')) return scan(CSS_CHECKS, text, file);
  const scripts = [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  const styles = [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]!);
  const markup = stripInline(text);
  return [
    ...scan(HTML_CHECKS, markup, file),
    ...scripts.flatMap((j) => scan(JS_CHECKS, j, `${file} (inline script)`)),
    ...styles.flatMap((c) => scan(CSS_CHECKS, c, `${file} (inline style)`)),
  ];
}

describe('remote-load detector', () => {
  it('finds what it should and ignores xml namespaces and local files', () => {
    expect(remoteLoads('a.html', '<link rel="stylesheet" href="https://x/x.css">')).not.toEqual([]);
    expect(remoteLoads('a.html', '<link rel="stylesheet" href="/assets/x.css">')).toEqual([]);
    expect(remoteLoads('a.html', '<script src="https://x/y.js"></script>')).not.toEqual([]);
    expect(remoteLoads('a.html', '<img src="a.png">')).not.toEqual([]);
    expect(remoteLoads('a.css', 'a{background:url(https://x/y.png)}')).not.toEqual([]);
    expect(remoteLoads('a.css', '@import "x.css";')).not.toEqual([]);
    expect(remoteLoads('a.js', 'fetch("https://x/y")')).not.toEqual([]);
    expect(remoteLoads('a.html', '<style>@font-face{}</style>')).not.toEqual([]);
    expect(remoteLoads('a.js', "createElementNS('http://www.w3.org/2000/svg','svg')")).toEqual([]);
    expect(remoteLoads('a.html', '<script type="module" src="/assets/a.js"></script>')).toEqual([]);
    expect(remoteLoads('a.html', '<script>var s="<img>"</script>')).toEqual([]);
  });
});

describe('gallery export (AC9)', () => {
  let html = '';
  beforeAll(async () => {
    const out = await exportGallery(join(tmp, 'gallery.html'));
    expect(out).toBe(join(tmp, 'gallery.html'));
    html = readFileSync(out, 'utf8');
  }, 120_000);

  it('writes one file: inline css and inline script, nothing else', () => {
    expect(readdirSync(tmp)).toEqual(['gallery.html']);
    expect(html).toMatch(/<style>[\s\S]+<\/style>/);
    expect(html).toMatch(/<script>[\s\S]+<\/script>/);
    const markup = stripInline(html);
    expect(markup.match(/<script\b/g)).toHaveLength(1);
    expect(markup.match(/<style\b/g)).toHaveLength(1);
  });

  it('loads nothing from a remote origin and needs no service', () => {
    expect(remoteLoads('gallery.html', html)).toEqual([]);
    expect(stripInline(html)).not.toMatch(/<link\b/);
  });

  it('carries the tokens of both themes and the sample data of the views', () => {
    expect(html).toContain('--color-bg');
    expect(html).toContain('data-theme');
    expect(html).toContain('Who owns pushes from several machines?');
    expect(html).toContain('prefers-color-scheme');
  });
});

describe('the app bundle (AC6)', () => {
  it('keeps the content-security policy and loads nothing from a remote origin', async () => {
    const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
    expect(indexHtml).toContain(
      `content="default-src 'self'; connect-src ws://127.0.0.1:*; style-src 'self' 'unsafe-inline'"`,
    );
    const outDir = join(tmp, 'dist');
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [react()],
      build: { outDir, emptyOutDir: true, target: 'es2022' },
    });
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else files.push(p);
      }
    };
    walk(outDir);
    expect(files.some((f) => f.endsWith('.css'))).toBe(true);
    expect(files.some((f) => f.endsWith('.js'))).toBe(true);
    for (const f of files.filter((x) => /\.(html|css|js)$/.test(x))) {
      expect(remoteLoads(f, readFileSync(f, 'utf8')), f).toEqual([]);
    }
    expect(files.filter((f) => /\.(woff2?|ttf|otf|eot)$/.test(f))).toEqual([]);
  }, 120_000);
});
