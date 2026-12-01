#!/usr/bin/env node
/**
 * Regenerates the `<!-- prompt-rules:begin ... -->` blocks in every plugin agent and
 * command prompt from the single source `hooks/lib/prompt-rules.js` (AISDLC-651.2).
 *
 * Usage:
 *   node ai-sdlc-plugin/scripts/sync-prompt-rules.mjs          # rewrite drifted blocks
 *   node ai-sdlc-plugin/scripts/sync-prompt-rules.mjs --check  # exit 1 if any block drifted
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pluginDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const { syncPromptRules, findPromptRulesBlock, syncStandingRules, loadCatalogEvents } = require(
  join(pluginDir, 'hooks', 'lib', 'prompt-rules.js'),
);

const events = loadCatalogEvents(join(pluginDir, '..'));
const check = process.argv.includes('--check');
let drifted = 0;

// Plugin skills carry blocks too (AISDLC-1495): `skills/<name>/SKILL.md`.
const prompts = [
  ...['agents', 'commands'].flatMap((dir) =>
    readdirSync(join(pluginDir, dir))
      .filter((n) => n.endsWith('.md'))
      .map((f) => `${dir}/${f}`),
  ),
  ...readdirSync(join(pluginDir, 'skills'))
    .filter((d) => existsSync(join(pluginDir, 'skills', d, 'SKILL.md')))
    .map((d) => `skills/${d}/SKILL.md`),
];

for (const rel of prompts) {
  const path = join(pluginDir, rel);
  const before = readFileSync(path, 'utf-8');
  const after = syncStandingRules(syncPromptRules(before), events);
  if (after === before) continue;
  drifted += 1;
  if (check) {
    console.error(`drifted: ${rel}`);
  } else {
    writeFileSync(path, after);
    console.log(`updated: ${rel}`);
  }
}

process.exit(check && drifted > 0 ? 1 : 0);
