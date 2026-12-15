import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const app = join(import.meta.dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules' || name === 'target' || name === 'dist') continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** AISDLC-1568 AC3, OQ-8 (DEC-0485): notices are in-app rows; the app asks the system for none. */
describe('the app calls no operating-system notification interface', () => {
  const sources = walk(join(app, 'src')).filter(
    (f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f),
  );
  it('finds the sources', () => expect(sources.length).toBeGreaterThan(10));
  it.each(sources)('%s uses neither the web Notification interface nor a Tauri plugin', (file) => {
    const src = readFileSync(file, 'utf8');
    expect(src).not.toMatch(/\bnew\s+Notification\b/);
    expect(src).not.toMatch(/\bNotification\s*\.\s*(requestPermission|permission)\b/);
    expect(src).not.toMatch(/\b(window|globalThis|self)\s*\.\s*Notification\b/);
    expect(src).not.toMatch(/['"]Notification['"]\s+in\b/);
    expect(src).not.toMatch(/\bserviceWorker\b|\bshowNotification\b/);
    expect(src).not.toMatch(/plugin-notification|tauri-plugin-notification/);
  });
  it('depends on no notification plugin and grants no notification permission', () => {
    const pkg = readFileSync(join(app, 'package.json'), 'utf8');
    expect(pkg).not.toMatch(/notification/i);
    const tauri = join(app, 'src-tauri');
    const files = walk(tauri).filter((f) => /\.(toml|json|rs)$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/notification/i);
    }
  });
  it('has a built bundle with none, when one is built', () => {
    const dist = join(app, 'dist');
    if (!existsSync(dist)) return;
    for (const f of walk(dist).filter((x) => /\.js$/.test(x))) {
      const js = readFileSync(f, 'utf8');
      expect(js, f).not.toMatch(
        /new\s+Notification\b|Notification\.requestPermission|plugin-notification/,
      );
    }
  });
});
