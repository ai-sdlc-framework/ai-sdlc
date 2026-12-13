#!/usr/bin/env node
/**
 * check-runtime-deps.mjs — fail when a non-test source file of a published
 * package imports a package that is not in that package's `dependencies`,
 * `peerDependencies` or `optionalDependencies` (AISDLC-1559).
 *
 * Background: `pipeline-cli` imported `ajv` at runtime while declaring it only
 * under `devDependencies`, so an install without dev dependencies could not
 * resolve it. No existing check covered this (`check-publishable-package-configs`
 * audits publishConfig only), so this is a new, separate check.
 *
 * Scope: the packages listed in CHECKED_PACKAGES. Type-only imports are erased
 * at build time and are ignored. Node builtins, relative paths and the
 * package's own name are ignored.
 *
 * Usage: node scripts/check-runtime-deps.mjs [--root <abs>] [<package-dir>...]
 * Exit code: 0 pass, 1 violation, 2 bad invocation.
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { join, resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CHECKED_PACKAGES = ['pipeline-cli'];
const SOURCE_DIRS = ['src', 'bin', 'attestation-core'];
const SOURCE_EXTS = new Set(['.ts', '.tsx', '.mts', '.js', '.mjs', '.cjs']);
const DEP_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'];
const BUILTINS = new Set(builtinModules);

export function isTestFile(rel) {
  return (
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel) ||
    /(^|\/)(__tests__|__mocks__|__test-helpers|test|tests|fixtures)\//.test(rel) ||
    /-fixtures\.[cm]?[jt]sx?$/.test(rel) ||
    /\.d\.ts$/.test(rel)
  );
}

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** Package name for a bare specifier, or null when it is not an npm package. */
export function packageNameOf(spec) {
  if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('#')) return null;
  if (spec.includes(':')) return null; // node:, https: and other URL schemes
  const parts = spec.split('/');
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  if (BUILTINS.has(name)) return null;
  return name;
}

/** Runtime (non type-only) package names imported by a source text. */
export function extractImportedPackages(source) {
  const text = stripComments(source);
  const specs = [];
  const patterns = [
    /\b(?:import|export)\s+(?!type\b)[\w$*\s{},]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /^\s*import\s*['"]([^'"]+)['"]/gm,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) specs.push(m[1]);
  }
  return new Set(specs.map(packageNameOf).filter(Boolean));
}

function* walk(dir, rel = '') {
  for (const n of readdirSync(dir).sort()) {
    if (n === 'node_modules' || n === 'dist' || n.startsWith('.')) continue;
    const abs = join(dir, n);
    const r = rel ? `${rel}/${n}` : n;
    if (statSync(abs).isDirectory()) yield* walk(abs, r);
    else yield [abs, r];
  }
}

/** Returns violation strings for one package directory. */
export function checkPackage(root, pkgDir) {
  const pkg = JSON.parse(readFileSync(join(root, pkgDir, 'package.json'), 'utf-8'));
  const declared = new Set(DEP_FIELDS.flatMap((f) => Object.keys(pkg[f] ?? {})));
  const violations = [];
  for (const sub of SOURCE_DIRS) {
    const base = join(root, pkgDir, sub);
    if (!existsSync(base)) continue;
    for (const [abs, rel] of walk(base, sub)) {
      if (!SOURCE_EXTS.has(extname(abs)) || isTestFile(rel)) continue;
      for (const name of extractImportedPackages(readFileSync(abs, 'utf-8'))) {
        if (name === pkg.name || declared.has(name)) continue;
        violations.push(
          `${pkgDir}/${rel}: imports "${name}" which is not in dependencies, peerDependencies or optionalDependencies of ${pkg.name}`,
        );
      }
    }
  }
  return violations;
}

function main() {
  const args = process.argv.slice(2);
  let root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const pkgs = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--root' && args[i + 1]) root = resolve(args[++i]);
    else if (args[i].startsWith('-')) {
      process.stderr.write(`Unknown argument: ${args[i]}\n`);
      process.exit(2);
    } else pkgs.push(args[i]);
  }
  const targets = pkgs.length ? pkgs : CHECKED_PACKAGES;
  const violations = targets.flatMap((p) => checkPackage(root, p));
  if (violations.length === 0) {
    process.stdout.write(`check-runtime-deps: ${targets.join(', ')} OK\n`);
    return;
  }
  process.stderr.write(`check-runtime-deps: ${violations.length} violation(s) (AISDLC-1559).\n`);
  for (const v of violations) process.stderr.write(`  - ${v}\n`);
  process.stderr.write('Move the package into "dependencies" (not devDependencies).\n');
  process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
