/**
 * CLI startup guard (AISDLC-1658, DEC-0439): the entries that lazy-load their subcommand modules
 * keep their top-level static imports to a fixed light set, and every bin shim loads its CLI after
 * turning the compile cache on.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = resolve(SRC, '../bin');

/** Value (not type-only) static import and re-export specifiers of one TypeScript file. */
function staticImports(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const found: string[] = [];
  const re = /^(import|export)\s+(type\s+)?(?:(\{[^}]*\}|[\w*][^'";{]*?)\s+from\s+)?'([^']+)';/gm;
  for (const [, keyword, typeOnly, clause, spec] of text.matchAll(re)) {
    if (typeOnly || (keyword === 'export' && !clause)) continue;
    const names = clause?.startsWith('{') ? clause.slice(1, -1).split(',') : undefined;
    const allTypes = names
      ?.map((n) => n.trim())
      .filter(Boolean)
      .every((n) => n.startsWith('type '));
    if (!allTypes) found.push(spec!);
  }
  return found;
}

/** Third-party packages the static import graph of `entry` loads. */
function packagesLoadedBy(entry: string): string[] {
  const seen = new Set<string>();
  const packages = new Set<string>();
  const walk = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of staticImports(file)) {
      if (spec.startsWith('.')) {
        const source = resolve(dirname(file), spec.replace(/\.js$/, '.ts'));
        if (existsSync(source)) walk(source);
      } else if (!spec.startsWith('node:')) {
        packages.add(spec);
      }
    }
  };
  walk(entry);
  return [...packages].sort();
}

const local = (specs: string[]): string[] =>
  [...new Set(specs.filter((s) => s.startsWith('.')))].sort();

/**
 * The static imports each lazy entry may keep: leaf modules used outside a subcommand or with no
 * third-party dependency. A subcommand module belongs in `await import()` inside its handler; do
 * not add it here.
 */
const ALLOWED: Record<string, string[]> = {
  hierarchy: [
    '../bin-dir.js',
    '../decisions/feature-flag.js',
    '../decisions/projection.js',
    '../dispatch/board-dir.js',
    '../dor/dispatch-readiness.js',
    '../harness-defaults.js',
    '../hierarchy/budget.js',
    '../hierarchy/canary.js',
    '../hierarchy/demo.js',
    '../hierarchy/disk-report.js',
    '../hierarchy/emit.js',
    '../hierarchy/escalation-file.js',
    '../hierarchy/executor-cap.js',
    '../hierarchy/gh-calls.js',
    '../hierarchy/gh-read-cache.js',
    '../hierarchy/gh-usage.js',
    '../hierarchy/lease-policy.js',
    '../hierarchy/peer-guard.js',
    '../hierarchy/pr-snapshot.js',
    '../hierarchy/preflight.js',
    '../hierarchy/registry.js',
    '../hierarchy/restart-lock.js',
    '../hierarchy/rotate-request.js',
    '../hierarchy/scale.js',
    '../hierarchy/system-runner.js',
    '../hierarchy/tick-failures.js',
    '../hierarchy/tick-log.js',
    '../hierarchy/trusted-root.js',
    '../routing/artifacts-dir.js',
    '../routing/model-unavailable.js',
    '../runtime/exec.js',
    '../runtime/verify-slots.js',
    '../steps/worktree-reuse.js',
    '../telemetry/timings.js',
    '../usage/launch.js',
    './argv.js',
  ],
  dispatch: [
    '../clock.js',
    '../dispatch/board-dir.js',
    '../dispatch/sessions.js',
    '../dor/dispatch-readiness.js',
    '../hierarchy/filing-branches.js',
    '../hierarchy/gh-read-cache.js',
    '../hierarchy/landed-issue-comments.js',
    '../hierarchy/pr-snapshot.js',
    '../hierarchy/pr-state.js',
    '../hierarchy/reconcile-lock.js',
    '../hierarchy/scheduler.js',
    '../hierarchy/system-runner.js',
    '../kpi/mitigations.js',
    '../orchestrator/dispatch-bg-agent.js',
    '../orchestrator/stale-cache-reverify.js',
    '../runtime/exec.js',
    './argv.js',
  ],
  decisions: [
    '../decisions/answer-authority.js',
    '../decisions/catalog-root.js',
    '../decisions/decision-record.js',
    '../decisions/decision-support-surface.js',
    '../decisions/escalation-precheck.js',
    '../decisions/event-log.js',
    '../decisions/evidence-ledger.js',
    '../decisions/feature-flag.js',
    '../decisions/governance-fallback.js',
    '../decisions/historical-import.js',
    '../decisions/notebook-summary.js',
    '../decisions/projection.js',
    '../decisions/research-subagent.js',
    '../decisions/timebox.js',
    '../dispatch/board-dir.js',
    '../hierarchy/system-runner.js',
    '../kpi/causes.js',
    '../kpi/mitigations.js',
    './decisions-ledger.js',
  ],
};

const MAIN: Record<string, RegExp> = {
  hierarchy: /^export async function runHierarchyCli\(/m,
  dispatch: /^export async function runDispatchCli\(/m,
  decisions: /^export function buildDecisionsCli\(/m,
};

describe('lazy CLI entries', () => {
  for (const [name, allowed] of Object.entries(ALLOWED)) {
    const entry = join(SRC, 'cli', `${name}.ts`);

    it(`cli-${name} adds no top-level static import of a subcommand module`, () => {
      expect(local(staticImports(entry))).toEqual(allowed);
    });

    it(`cli-${name} awaits no import before a subcommand is chosen`, () => {
      // An `await import()` directly in the entry function's body runs for every subcommand.
      const text = readFileSync(entry, 'utf8');
      const from = text.search(MAIN[name]!);
      expect(from).toBeGreaterThan(-1);
      const body = text.slice(from, text.indexOf('\n}\n', from));
      expect(body).not.toMatch(/^ {2}(?:const|let)\b.*await import\(/m);
    });

    it(`cli-${name} loads no heavy package before a subcommand runs`, () => {
      const packages = packagesLoadedBy(entry);
      // `@ai-sdlc/reference/log` imports node builtins only (the shared log, AISDLC-1691).
      const light = ['yargs', 'yargs/helpers', '@ai-sdlc/reference/log'];
      expect(packages.filter((p) => !light.includes(p))).toEqual([]);
    });
  }
});

describe('bin shims', () => {
  const shims = readdirSync(BIN).filter((f) => f.endsWith('.mjs'));

  it('import only the command span and the compile cache statically', () => {
    const offenders = shims.flatMap((f) =>
      staticImports(join(BIN, f))
        .filter((s) => s !== 'node:module' && s !== '../dist/cli/command-span.js')
        .map((s) => `${relative(BIN, join(BIN, f))}: ${s}`),
    );
    expect(offenders).toEqual([]);
  });

  it('turn the compile cache on before loading the CLI', () => {
    for (const f of shims) {
      const text = readFileSync(join(BIN, f), 'utf8');
      const enabled = text.indexOf('enableCompileCache?.();');
      expect(enabled, f).toBeGreaterThan(-1);
      expect(text.indexOf('await import('), f).toBeGreaterThan(enabled);
    }
  });
});
