#!/usr/bin/env node
/**
 * check-substrate-contract.mjs — RFC-0028 Phase 2 CI integrity gate.
 *
 * Runs 9 type-registry assertions against every Substrate Contract file
 * discovered in the repository. These assertions implement the CI integrity
 * gate described in RFC-0028 §4 — the fourth drift-detection mechanism
 * complementing RFC-0009 §7.2's three orchestrator-side rules.
 *
 * Assertions (in order):
 *
 * 1. Registry key matches contract `soulId` field
 *    Catches: mis-registration drift (RFC-0009 §3 Substrate Invariants violation)
 *    Method: filename without extension MUST equal `spec.soulId`
 *
 * 2. `soulId` ∈ runtime soul-membership set
 *    Catches: phantom-Soul DID registration (RFC-0009 §5.2 souls[] integrity)
 *    Method: `spec.soulId` must appear in the tessellation config `souls[]`
 *    §4.2 concrete catch: the exact failure mode surfaced in the reference platform
 *
 * 3. Eρ₅ compliance locks INVIOLABLE on declared-vulnerable Soul DIDs
 *    Catches: categorical gate bypass at authoring time (RFC-0009 §7.1 Eρ₅)
 *    Method: when `spec.compliance.vulnerableAudience === true`, the contract
 *    MUST declare `requiresVulnerableAudienceLockout` in `spec.compliance.locks`
 *    with value `true`
 *
 * 4. Director agent ∈ council membership
 *    Catches: cross-soul authority leak (RFC-0009 §12 Cross-Soul Isolation)
 *    Method: `spec.council.director` must be in `spec.council.agentIds[]`
 *
 * 5. Substrate marker keys ∈ shared SSOT marker registry
 *    Catches: substrate contamination (RFC-0009 §3 No-Soul-Conditionals-in-Substrate)
 *    Method: every key in `spec.markerKeys[]` must appear in the marker registry
 *
 * 6. Contract validates against `spec/schemas/substrate-contract.v1.schema.json`
 *    Catches: missing sub-contracts, fields without `namedConsumer` or
 *    `defaultFallback`, and a boolean lock that is not the literal `true`
 *
 * 7. `namedConsumer` file exists (RFC-0028 §3.2 no-dead-wires)
 *    Method: the path before any `#symbol` must be a file inside the repository
 *
 * 8. Compliance locks are preserved (RFC-0028 §5, §6)
 *    Method: every lock a contract declares on the base ref is still declared,
 *    with the same strength, in the working tree
 *
 * 9. Field classification matches RFC-0028 §7.1
 *    Method: a canonical name carries its canonical `identityClass`; a novel
 *    name is never `evolving`
 *
 * Cold-start behavior (AC-8): gate is a no-op when no substrate contracts exist
 * (in the working tree and on the base ref).
 * Deterministic: no LLM, no network I/O.
 *
 * Decision routing: assertion failure emits `Decision: substrate-structural-drift-detected`
 * via `cli-decisions.mjs add` (RFC-0035 default-on Decision Catalog). If
 * `pipeline-cli/bin/cli-decisions.mjs` is absent (fresh clone), emission is skipped
 * gracefully — the exit-code gate still fires.
 *
 * Usage:
 *   node scripts/check-substrate-contract.mjs
 *   node scripts/check-substrate-contract.mjs --contracts-dir <path>
 *   node scripts/check-substrate-contract.mjs --tessellation <path>
 *   node scripts/check-substrate-contract.mjs --marker-registry <path>
 *   node scripts/check-substrate-contract.mjs --repo-root <path>
 *   node scripts/check-substrate-contract.mjs --base-ref <ref>
 *
 * Environment variables:
 *   AI_SDLC_BYPASS_ALL_GATES=1    — bypass this gate (and all others)
 *   AI_SDLC_SKIP_SUBSTRATE_GATE=1 — skip just this gate
 *   AI_SDLC_SKIP_DECISION_EMIT=1  — skip Decision Catalog emission on failure
 *   AI_SDLC_SUBSTRATE_BASE_REF    — base ref for assertion 8 (default origin/main).
 *                                   A ref given explicitly must resolve.
 *
 * Exit codes:
 *   0 — all assertions passed, OR no substrate contracts discovered (cold-start)
 *   1 — one or more assertions failed
 *
 * Contract file format (substrate-contracts/<soulId>.json): see
 * spec/schemas/substrate-contract.v1.schema.json and
 * docs/tutorials/13-authoring-substrate-contract.md.
 *
 * Tessellation config (substrate-contracts/tessellation.json):
 * { "souls": ["<soulId>", ...] }
 *
 * Marker registry (substrate-contracts/marker-registry.json):
 * { "markers": ["<markerKey>", ...] }
 *
 * @see spec/rfcs/RFC-0028-engineering-axis-substrate-enforcement.md §4
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, basename, dirname, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(__dirname, '..');
const DEFAULT_CONTRACTS_SUBDIR = 'substrate-contracts';
const TESSELLATION_FILENAME = 'tessellation.json';
const MARKER_REGISTRY_FILENAME = 'marker-registry.json';
const EXPECTED_KIND = 'SubstrateContract';
const DEFAULT_BASE_REF = 'origin/main';
const SCHEMA_DIR = join(__dirname, '..', 'spec', 'schemas');

/** Field names per canonical class, RFC-0028 §7.1. Any other name is novel and `core`. */
export const CANONICAL_CORE_FIELDS = [
  'requiresTenantPhysicalIsolation',
  'requiresVulnerableAudienceLockout',
  'HIPAA',
  'PCI-DSS',
  'SOC2',
  'FedRAMP',
  'GDPR',
  'director',
  'orchestratorAgentId',
  'complianceFloor',
];
export const CANONICAL_EVOLVING_FIELDS = [
  'observerCooldownMs',
  'cadenceMinIntervalDays',
  'bidDiversityWeight',
  'recencyHalfLife',
  'clustering.similarityThreshold',
  'tenantQuotaShare',
];

// ── Types (JSDoc shapes for IDE / documentation) ─────────────────────────────

/**
 * @typedef {{ soulId: string; council?: CouncilSpec; compliance?: ComplianceSpec; markerKeys?: string[]; fields?: SubstrateField[] }} ContractSpec
 * @typedef {{ director?: string; agentIds?: string[] }} CouncilSpec
 * @typedef {{ vulnerableAudience?: boolean; locks?: Record<string, boolean | undefined> }} ComplianceSpec
 * @typedef {{ name: string; namedConsumer: string; defaultFallback: string; identityClass?: string; complianceLockKind?: string }} SubstrateField
 * @typedef {{ apiVersion?: string; kind: string; metadata?: { name?: string }; spec: ContractSpec }} SubstrateContract
 * @typedef {{ souls: string[] }} TessellationConfig
 * @typedef {{ markers: string[] }} MarkerRegistry
 */

/**
 * @typedef {{
 *   passed: boolean;
 *   assertionId: 1|2|3|4|5|6|7|8|9;
 *   soulId: string;
 *   field?: string;
 *   message: string;
 *   decisionSummary?: string;
 * }} AssertionResult
 */

/**
 * @typedef {{
 *   contractsFound: number;
 *   failures: AssertionResult[];
 *   passed: boolean;
 *   coldStart: boolean;
 * }} CheckResult
 */

// ── Contract discovery ────────────────────────────────────────────────────────

/**
 * Discover substrate contract files in the given directory.
 *
 * Each contract file must be `<soulId>.json` — NOT `tessellation.json` or
 * `marker-registry.json` (those are supporting files, not contracts).
 *
 * @param {string} contractsDir Absolute path to the `substrate-contracts/` dir
 * @returns {Array<{file: string; registryKey: string}>} Discovered contract files
 */
export function discoverContractFiles(contractsDir) {
  if (!existsSync(contractsDir)) return [];
  const entries = readdirSync(contractsDir).filter(
    (f) => f.endsWith('.json') && f !== TESSELLATION_FILENAME && f !== MARKER_REGISTRY_FILENAME,
  );
  return entries.map((f) => ({
    file: join(contractsDir, f),
    registryKey: basename(f, '.json'),
  }));
}

/**
 * Load and validate a substrate contract file.
 *
 * @param {string} filePath Absolute path to the contract JSON file
 * @returns {{ contract: SubstrateContract | null; error: string | null }}
 */
export function loadContract(filePath) {
  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch (err) {
    return { contract: null, error: `Cannot read file: ${String(err)}` };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return { contract: null, error: `JSON parse error: ${String(err)}` };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { contract: null, error: 'Contract must be a JSON object' };
  }
  if (parsed.kind !== EXPECTED_KIND) {
    return {
      contract: null,
      error: `Expected kind: "${EXPECTED_KIND}", got: "${String(parsed.kind)}"`,
    };
  }
  if (!parsed.spec || typeof parsed.spec !== 'object') {
    return { contract: null, error: 'Missing or invalid "spec" field' };
  }
  if (typeof parsed.spec.soulId !== 'string' || parsed.spec.soulId.trim() === '') {
    return { contract: null, error: 'spec.soulId must be a non-empty string' };
  }
  return { contract: /** @type {SubstrateContract} */ (parsed), error: null };
}

/**
 * Load the tessellation config from disk.
 *
 * Supports two formats:
 *   - `{ "souls": [...] }` (flat)
 *   - `{ "spec": { "souls": [...] } }` (structured, matches ai-sdlc resource pattern)
 *
 * @param {string} tessellationPath Absolute path to tessellation.json
 * @returns {{ config: TessellationConfig | null; error: string | null }}
 */
export function loadTessellationConfig(tessellationPath) {
  if (!existsSync(tessellationPath)) {
    return { config: null, error: null }; // graceful: missing → no assertion-2 run
  }
  let raw;
  try {
    raw = readFileSync(tessellationPath, 'utf8');
  } catch (err) {
    return { config: null, error: `Cannot read tessellation config: ${String(err)}` };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return { config: null, error: `Tessellation config JSON parse error: ${String(err)}` };
  }
  // Support both `{ souls: [...] }` and `{ spec: { souls: [...] } }`
  const souls =
    (Array.isArray(parsed?.spec?.souls) ? parsed.spec.souls : null) ??
    (Array.isArray(parsed?.souls) ? parsed.souls : null);
  if (!souls) {
    return {
      config: null,
      error: 'Tessellation config must have "souls" array at root or under "spec"',
    };
  }
  return { config: { souls: /** @type {string[]} */ (souls) }, error: null };
}

/**
 * Load the marker registry from disk.
 *
 * @param {string} registryPath Absolute path to marker-registry.json
 * @returns {{ registry: MarkerRegistry | null; error: string | null }}
 */
export function loadMarkerRegistry(registryPath) {
  if (!existsSync(registryPath)) {
    return { registry: null, error: null }; // graceful: missing → no assertion-5 run
  }
  let raw;
  try {
    raw = readFileSync(registryPath, 'utf8');
  } catch (err) {
    return { registry: null, error: `Cannot read marker registry: ${String(err)}` };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return { registry: null, error: `Marker registry JSON parse error: ${String(err)}` };
  }
  // Support both `{ markers: [...] }` and `{ spec: { markers: [...] } }`
  const markers =
    (Array.isArray(parsed?.spec?.markers) ? parsed.spec.markers : null) ??
    (Array.isArray(parsed?.markers) ? parsed.markers : null);
  if (!markers) {
    return {
      registry: null,
      error: 'Marker registry must have "markers" array at root or under "spec"',
    };
  }
  return { registry: { markers: /** @type {string[]} */ (markers) }, error: null };
}

// ── Assertion implementations ─────────────────────────────────────────────────

/**
 * Assertion 1: Registry key matches contract `soulId` field.
 *
 * Catches mis-registration drift: a contract file whose filename does not match
 * the `soulId` declared inside it. The filename is the "registry key" — when
 * contracts are loaded from a directory named `<soulId>.json`, the two MUST agree.
 *
 * @param {SubstrateContract} contract
 * @param {string} registryKey Filename without the `.json` extension
 * @returns {AssertionResult}
 */
export function runAssertion1(contract, registryKey) {
  const soulId = contract.spec.soulId;
  const passed = soulId === registryKey;
  if (passed) {
    return { passed: true, assertionId: 1, soulId, message: 'Registry key matches soulId' };
  }
  const message = `Assertion 1 FAIL (mis-registration drift): registry key "${registryKey}" ≠ spec.soulId "${soulId}"`;
  return {
    passed: false,
    assertionId: 1,
    soulId,
    field: 'spec.soulId',
    message,
    decisionSummary: `Substrate-structural-drift-detected: Soul "${soulId}" — Assertion 1 (mis-registration drift): registry key "${registryKey}" does not match spec.soulId "${soulId}". Rename the contract file to "${soulId}.json" or update spec.soulId.`,
  };
}

/**
 * Assertion 2: `soulId` ∈ runtime soul-membership set.
 *
 * Catches phantom-Soul DID registration — the §4.2 concrete catch from the
 * reference platform. A Soul DID registered with a contract but absent from
 * the tessellation souls[] causes `assertAgentInSoul()`-equivalent checks to
 * return undefined-as-passing for every agent declared to belong to it.
 *
 * When no tessellation config is present, this assertion is skipped (returns
 * passed=true) — adopters that have not declared a tessellation config cannot
 * be blocked by a config they have not created.
 *
 * @param {SubstrateContract} contract
 * @param {TessellationConfig | null} tessellationConfig
 * @returns {AssertionResult}
 */
export function runAssertion2(contract, tessellationConfig) {
  const soulId = contract.spec.soulId;
  if (!tessellationConfig) {
    return {
      passed: true,
      assertionId: 2,
      soulId,
      message: 'No tessellation config — Assertion 2 skipped',
    };
  }
  const souls = tessellationConfig.souls;
  const passed = souls.includes(soulId);
  if (passed) {
    return {
      passed: true,
      assertionId: 2,
      soulId,
      message: `soulId "${soulId}" found in soul-membership set`,
    };
  }
  const message = `Assertion 2 FAIL (phantom-Soul DID registration — §4.2 concrete catch): soulId "${soulId}" is NOT in tessellation souls[${souls.join(', ')}]`;
  return {
    passed: false,
    assertionId: 2,
    soulId,
    field: 'spec.soulId',
    message,
    decisionSummary: `Substrate-structural-drift-detected: Soul "${soulId}" — Assertion 2 (phantom-Soul DID, RFC-0028 §4.2): soulId "${soulId}" missing from runtime soul-membership set [${souls.join(', ')}]. Add "${soulId}" to tessellation.json souls[] or remove the contract file.`,
  };
}

/**
 * Assertion 3: Eρ₅ compliance locks INVIOLABLE on declared-vulnerable Soul DIDs.
 *
 * Catches categorical gate bypass at authoring time (RFC-0009 §7.1 Eρ₅).
 * When a Soul DID declares `spec.compliance.vulnerableAudience === true`,
 * the contract MUST include `spec.compliance.locks.requiresVulnerableAudienceLockout === true`.
 *
 * When `spec.compliance` is absent, the assertion is skipped (passed) — the
 * compliance sub-contract is optional per RFC-0028 §3.1.
 *
 * @param {SubstrateContract} contract
 * @returns {AssertionResult}
 */
export function runAssertion3(contract) {
  const soulId = contract.spec.soulId;
  const compliance = contract.spec.compliance;
  if (!compliance || compliance.vulnerableAudience !== true) {
    return {
      passed: true,
      assertionId: 3,
      soulId,
      message: 'Soul not declared vulnerable — Assertion 3 skipped or not applicable',
    };
  }
  // Vulnerable soul MUST have the lock
  const locks = compliance.locks;
  const lockValue =
    locks && Object.prototype.hasOwnProperty.call(locks, 'requiresVulnerableAudienceLockout')
      ? locks['requiresVulnerableAudienceLockout']
      : undefined;
  const passed = lockValue === true;
  if (passed) {
    return {
      passed: true,
      assertionId: 3,
      soulId,
      message: 'Eρ₅ compliance lock requiresVulnerableAudienceLockout=true is set',
    };
  }
  const message =
    lockValue === undefined
      ? `Assertion 3 FAIL (compliance lock missing): Soul "${soulId}" declares vulnerableAudience=true but spec.compliance.locks.requiresVulnerableAudienceLockout is absent`
      : `Assertion 3 FAIL (compliance lock disabled): Soul "${soulId}" declares vulnerableAudience=true but spec.compliance.locks.requiresVulnerableAudienceLockout=${String(lockValue)} (must be true)`;
  return {
    passed: false,
    assertionId: 3,
    soulId,
    field: 'spec.compliance.locks.requiresVulnerableAudienceLockout',
    message,
    decisionSummary: `Substrate-structural-drift-detected: Soul "${soulId}" — Assertion 3 (Eρ₅ compliance lock, RFC-0028 §5): vulnerableAudience=true but requiresVulnerableAudienceLockout lock is ${lockValue === undefined ? 'missing' : String(lockValue)}. Set spec.compliance.locks.requiresVulnerableAudienceLockout to true.`,
  };
}

/**
 * Assertion 4: Director agent ∈ council membership.
 *
 * Catches cross-soul authority leak (RFC-0009 §12 Cross-Soul Isolation).
 * If a Soul DID's contract declares a `council.director`, that agent MUST
 * be listed in `council.agentIds[]`. A director not in the council is an
 * authority-leak that bypasses soul-isolation checks.
 *
 * When `spec.council` is absent, the assertion is skipped (passed).
 *
 * @param {SubstrateContract} contract
 * @returns {AssertionResult}
 */
export function runAssertion4(contract) {
  const soulId = contract.spec.soulId;
  const council = contract.spec.council;
  if (!council || council.director === undefined) {
    return {
      passed: true,
      assertionId: 4,
      soulId,
      message: 'No council sub-contract or no director — Assertion 4 skipped',
    };
  }
  const { director, agentIds } = council;
  if (!Array.isArray(agentIds)) {
    return {
      passed: false,
      assertionId: 4,
      soulId,
      field: 'spec.council.agentIds',
      message: `Assertion 4 FAIL (council misconfiguration): Soul "${soulId}" has council.director but council.agentIds is not an array`,
      decisionSummary: `Substrate-structural-drift-detected: Soul "${soulId}" — Assertion 4 (cross-soul authority leak, RFC-0028 §4): council.director "${String(director)}" declared but council.agentIds is missing or not an array. Add an agentIds array containing the director.`,
    };
  }
  const passed = agentIds.includes(director);
  if (passed) {
    return {
      passed: true,
      assertionId: 4,
      soulId,
      message: `Director "${director}" is in council membership`,
    };
  }
  const message = `Assertion 4 FAIL (cross-soul authority leak): Soul "${soulId}" director "${director}" is NOT in council agentIds [${agentIds.join(', ')}]`;
  return {
    passed: false,
    assertionId: 4,
    soulId,
    field: 'spec.council.director',
    message,
    decisionSummary: `Substrate-structural-drift-detected: Soul "${soulId}" — Assertion 4 (cross-soul authority leak, RFC-0028 §4): director "${director}" not in council agentIds [${agentIds.join(', ')}]. Add the director to spec.council.agentIds or correct the director value.`,
  };
}

/**
 * Assertion 5: Substrate marker keys ∈ shared SSOT marker registry.
 *
 * Catches substrate contamination (RFC-0009 §3 No-Soul-Conditionals-in-Substrate).
 * When a Soul DID's contract declares `spec.markerKeys[]`, every key MUST
 * exist in the shared SSOT marker registry. Unknown marker keys indicate
 * substrate contamination — soul-specific markers that haven't been registered.
 *
 * When `spec.markerKeys` is absent, OR when the marker registry file is absent,
 * the assertion is skipped (passed).
 *
 * @param {SubstrateContract} contract
 * @param {MarkerRegistry | null} markerRegistry
 * @returns {AssertionResult}
 */
export function runAssertion5(contract, markerRegistry) {
  const soulId = contract.spec.soulId;
  const markerKeys = contract.spec.markerKeys;
  if (!Array.isArray(markerKeys) || markerKeys.length === 0) {
    return {
      passed: true,
      assertionId: 5,
      soulId,
      message: 'No markerKeys declared — Assertion 5 skipped',
    };
  }
  if (!markerRegistry) {
    return {
      passed: true,
      assertionId: 5,
      soulId,
      message: 'No marker registry present — Assertion 5 skipped',
    };
  }
  const registeredSet = new Set(markerRegistry.markers);
  const unknown = markerKeys.filter((k) => !registeredSet.has(k));
  const passed = unknown.length === 0;
  if (passed) {
    return {
      passed: true,
      assertionId: 5,
      soulId,
      message: `All ${markerKeys.length} marker key(s) found in SSOT registry`,
    };
  }
  const message = `Assertion 5 FAIL (substrate contamination): Soul "${soulId}" declares unknown marker key(s): [${unknown.join(', ')}] — not in SSOT registry [${markerRegistry.markers.join(', ')}]`;
  return {
    passed: false,
    assertionId: 5,
    soulId,
    field: 'spec.markerKeys',
    message,
    decisionSummary: `Substrate-structural-drift-detected: Soul "${soulId}" — Assertion 5 (substrate contamination, RFC-0028 §4): unknown marker key(s) [${unknown.join(', ')}] not registered in SSOT marker registry. Register these keys in marker-registry.json or remove them from spec.markerKeys.`,
  };
}

// ── Schema, consumer, lock and classification assertions (6-9) ───────────────

let cachedValidator;

/** Compiled lazily so a repository with no contracts needs neither ajv nor the schema. */
function contractValidator() {
  if (!cachedValidator) {
    const require = createRequire(import.meta.url);
    const Ajv2020 = require('ajv/dist/2020.js').default;
    const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
    const read = (name) => JSON.parse(readFileSync(join(SCHEMA_DIR, name), 'utf8'));
    ajv.addSchema(read('common.schema.json'));
    cachedValidator = ajv.compile(read('substrate-contract.v1.schema.json'));
  }
  return cachedValidator;
}

function failure(assertionId, soulId, field, detail) {
  const message = `Assertion ${assertionId} FAIL: Soul "${soulId}" ${detail}`;
  return {
    passed: false,
    assertionId,
    soulId,
    field,
    message,
    decisionSummary: `Substrate-structural-drift-detected: ${message}`,
  };
}

const declaredFields = (contract) =>
  (Array.isArray(contract?.spec?.fields) ? contract.spec.fields : []).filter(
    (f) => f && typeof f === 'object',
  );

/** Assertion 6: the contract validates against the SubstrateContract schema. */
export function checkSchema(contract) {
  const validate = contractValidator();
  if (validate(contract)) return [];
  const soulId = contract.spec.soulId;
  return validate.errors.map((e) => {
    const path = e.instancePath || '/';
    const extra = e.params?.additionalProperty ? ` ("${e.params.additionalProperty}")` : '';
    return failure(6, soulId, path, `schema violation at ${path}: ${e.message}${extra}`);
  });
}

/** Assertion 7: every `namedConsumer` names a file inside the repository. */
export function checkNamedConsumers(contract, repoRoot) {
  const failures = [];
  for (const field of declaredFields(contract)) {
    if (typeof field.namedConsumer !== 'string' || field.namedConsumer === '') continue;
    const path = field.namedConsumer.split('#')[0];
    const full = resolve(repoRoot, path);
    const rel = relative(resolve(repoRoot), full);
    const inside = rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
    if (path && inside && existsSync(full) && statSync(full).isFile()) continue;
    failures.push(
      failure(
        7,
        contract.spec.soulId,
        'spec.fields.namedConsumer',
        `field "${String(field.name)}" names consumer "${field.namedConsumer}" but no such file exists in the repository`,
      ),
    );
  }
  return failures;
}

/** Assertion 9: `identityClass` agrees with the RFC-0028 §7.1 taxonomy. */
export function checkFieldClasses(contract) {
  const failures = [];
  for (const { name, identityClass } of declaredFields(contract)) {
    if (identityClass === undefined) continue;
    const canonical = CANONICAL_EVOLVING_FIELDS.includes(name) ? 'evolving' : 'core';
    if (identityClass === canonical) continue;
    const kind = CANONICAL_CORE_FIELDS.includes(name) || canonical === 'evolving';
    failures.push(
      failure(
        9,
        contract.spec.soulId,
        'spec.fields.identityClass',
        `${kind ? 'canonical' : 'novel'} field "${String(name)}" is marked "${String(identityClass)}" but must be "${canonical}" (RFC-0028 §7.1)`,
      ),
    );
  }
  return failures;
}

/** Every compliance lock a contract declares, as `id -> strength`. */
function collectLocks(contract) {
  const locks = new Map();
  const compliance = contract?.spec?.compliance ?? {};
  if (compliance.vulnerableAudience === true) locks.set('compliance.vulnerableAudience', 'true');
  if (compliance.complianceFloor !== undefined) {
    locks.set('compliance.complianceFloor', JSON.stringify(compliance.complianceFloor));
  }
  for (const regime of Array.isArray(compliance.regimes) ? compliance.regimes : []) {
    locks.set(`compliance.regimes.${String(regime)}`, 'declared');
  }
  for (const [name, value] of Object.entries(compliance.locks ?? {})) {
    // `false` is not a lock, so there is nothing to preserve.
    if (value !== false) locks.set(`compliance.locks.${name}`, JSON.stringify(value));
  }
  for (const field of declaredFields(contract)) {
    if (field.complianceLockKind !== undefined) {
      locks.set(
        `fields.${String(field.name)}.complianceLockKind`,
        String(field.complianceLockKind),
      );
    }
  }
  return locks;
}

/** Assertion 8: no lock of the base contract is missing or changed. */
export function checkLocksPreserved(baseContract, contract, soulId) {
  const current = collectLocks(contract);
  const failures = [];
  for (const [id, strength] of collectLocks(baseContract)) {
    if (current.get(id) === strength) continue;
    failures.push(
      failure(
        8,
        soulId,
        `spec.${id}`,
        `compliance lock "${id}" is on the base ref but is ${current.has(id) ? 'loosened' : 'missing'}`,
      ),
    );
  }
  return failures;
}

/**
 * A copy of the environment without git's repository variables, which hooks
 * export and which override `-C` (AISDLC-1129). The same list as `gitSafeEnv()`
 * in pre-push-patch-coverage.mjs, held here so this script stays self-contained.
 */
function gitSafeEnv() {
  const env = { ...process.env };
  for (const key of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_PREFIX',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  ]) {
    delete env[key];
  }
  return env;
}

function git(repoRoot, args) {
  return execFileSync('git', ['-C', repoRoot, ...args], {
    env: gitSafeEnv(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Read the contracts as they are on the base ref (its merge base with HEAD when
 * history allows). A missing default ref skips the comparison; a missing
 * explicit ref is an error.
 *
 * @returns {{ contracts: Map<string, object>; error: string | null }}
 */
export function loadBaseContracts(repoRoot, contractsDir, baseRef) {
  const contracts = new Map();
  const dir = relative(resolve(repoRoot), resolve(contractsDir)).split('\\').join('/');
  if (dir.startsWith('..') || isAbsolute(dir)) return { contracts, error: null };
  let ref = baseRef || DEFAULT_BASE_REF;
  try {
    git(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  } catch {
    const error = baseRef ? `base ref "${baseRef}" does not resolve to a commit` : null;
    return { contracts, error };
  }
  try {
    ref = git(repoRoot, ['merge-base', ref, 'HEAD']).trim();
  } catch {
    // Shallow checkout: compare with the ref itself.
  }
  const names = git(repoRoot, ['ls-tree', '--name-only', ref, '--', `${dir || '.'}/`])
    .split('\n')
    .filter(Boolean)
    .map((p) => basename(p))
    .filter(
      (f) => f.endsWith('.json') && f !== TESSELLATION_FILENAME && f !== MARKER_REGISTRY_FILENAME,
    );
  for (const name of names) {
    try {
      const raw = git(repoRoot, ['show', `${ref}:./${dir ? `${dir}/` : ''}${name}`]);
      contracts.set(basename(name, '.json'), JSON.parse(raw));
    } catch {
      // Unparseable on the base ref: it declared no readable lock.
    }
  }
  return { contracts, error: null };
}

// ── Orchestration ─────────────────────────────────────────────────────────────

/**
 * Run assertions 1-5 on a single contract.
 *
 * @param {SubstrateContract} contract
 * @param {string} registryKey Filename without extension (for Assertion 1)
 * @param {TessellationConfig | null} tessellationConfig
 * @param {MarkerRegistry | null} markerRegistry
 * @returns {AssertionResult[]}
 */
export function runContractAssertions(contract, registryKey, tessellationConfig, markerRegistry) {
  return [
    runAssertion1(contract, registryKey),
    runAssertion2(contract, tessellationConfig),
    runAssertion3(contract),
    runAssertion4(contract),
    runAssertion5(contract, markerRegistry),
  ];
}

/**
 * Run the full substrate contract integrity gate.
 *
 * @param {{
 *   repoRoot?: string;
 *   contractsDir?: string;
 *   tessellationPath?: string;
 *   markerRegistryPath?: string;
 *   baseRef?: string;
 * }} options
 * @returns {CheckResult}
 */
export function runGate(options = {}) {
  const repoRoot = options.repoRoot ?? DEFAULT_REPO_ROOT;
  const contractsDir = options.contractsDir ?? join(repoRoot, DEFAULT_CONTRACTS_SUBDIR);
  const tessellationPath = options.tessellationPath ?? join(contractsDir, TESSELLATION_FILENAME);
  const markerRegistryPath =
    options.markerRegistryPath ?? join(contractsDir, MARKER_REGISTRY_FILENAME);

  // Discover contract files
  const contractEntries = discoverContractFiles(contractsDir);

  const base = loadBaseContracts(repoRoot, contractsDir, options.baseRef);

  // Cold-start: no contracts here or on the base ref → no-op
  if (contractEntries.length === 0 && base.contracts.size === 0 && !base.error) {
    return { contractsFound: 0, failures: [], passed: true, coldStart: true };
  }

  // Load supporting files (tessellation + marker registry)
  // Errors in supporting files are non-fatal — the individual assertions gracefully
  // skip when the files are absent, but structural errors are reported as failures.
  const tessellationResult = loadTessellationConfig(tessellationPath);
  const markerRegistryResult = loadMarkerRegistry(markerRegistryPath);

  /** @type {AssertionResult[]} */
  const allFailures = [];

  if (base.error) {
    allFailures.push(failure(8, '<base-ref>', 'base-ref', base.error));
  }
  const present = new Set(contractEntries.map((e) => e.registryKey));
  for (const [key, baseContract] of base.contracts) {
    if (!present.has(key)) allFailures.push(...checkLocksPreserved(baseContract, null, key));
  }

  // Report config-file parse errors as failures so they block the gate
  if (tessellationResult.error) {
    allFailures.push({
      passed: false,
      assertionId: 2,
      soulId: '<tessellation-config>',
      field: 'tessellation.json',
      message: `Tessellation config error: ${tessellationResult.error}`,
      decisionSummary: `Substrate-structural-drift-detected: tessellation.json parse error — ${tessellationResult.error}`,
    });
  }
  if (markerRegistryResult.error) {
    allFailures.push({
      passed: false,
      assertionId: 5,
      soulId: '<marker-registry>',
      field: 'marker-registry.json',
      message: `Marker registry error: ${markerRegistryResult.error}`,
      decisionSummary: `Substrate-structural-drift-detected: marker-registry.json parse error — ${markerRegistryResult.error}`,
    });
  }

  // Run assertions on each contract
  for (const { file, registryKey } of contractEntries) {
    const { contract, error } = loadContract(file);
    if (error) {
      allFailures.push({
        passed: false,
        assertionId: 1,
        soulId: registryKey,
        field: file,
        message: `Contract load error in "${file}": ${error}`,
        decisionSummary: `Substrate-structural-drift-detected: contract file "${file}" could not be loaded — ${error}`,
      });
      continue;
    }
    const results = runContractAssertions(
      contract,
      registryKey,
      tessellationResult.config,
      markerRegistryResult.registry,
    );
    for (const result of results) {
      if (!result.passed) {
        allFailures.push(result);
      }
    }
    allFailures.push(
      ...checkSchema(contract),
      ...checkNamedConsumers(contract, repoRoot),
      ...checkFieldClasses(contract),
    );
    const baseContract = base.contracts.get(registryKey);
    if (baseContract) {
      allFailures.push(...checkLocksPreserved(baseContract, contract, contract.spec.soulId));
    }
  }

  return {
    contractsFound: contractEntries.length,
    failures: allFailures,
    passed: allFailures.length === 0,
    coldStart: false,
  };
}

// ── Decision emission ─────────────────────────────────────────────────────────

/**
 * Attempt to emit a Decision via `cli-decisions.mjs add`.
 *
 * No-op when the CLI binary is absent (fresh clone, docs-only worktree).
 * Errors during emission are logged to stderr but do NOT cause the gate to
 * change its exit code — the exit-code gate is the hard mechanism.
 *
 * @param {AssertionResult} failure
 * @param {string} repoRoot
 */
export function emitDecision(failure, repoRoot) {
  const cliBin = join(repoRoot, 'pipeline-cli', 'bin', 'cli-decisions.mjs');
  if (!existsSync(cliBin)) return; // graceful skip on fresh clone
  if (process.env['AI_SDLC_SKIP_DECISION_EMIT'] === '1') return;

  const summary = failure.decisionSummary ?? failure.message;
  const soulId = failure.soulId;

  try {
    execFileSync(
      process.execPath,
      [
        cliBin,
        'add',
        '--summary',
        summary,
        '--scope',
        'substrate-enforcement',
        '--option',
        'fix:Correct the contract field causing the assertion failure',
        '--option',
        'exempt:Document an RFC-approved exemption for this soul',
        '--recommended',
        'fix',
        '--reason',
        'The assertion failed against the declared contract, so the field is what to correct.',
      ],
      { cwd: repoRoot, env: gitSafeEnv(), stdio: 'pipe', timeout: 10_000 },
    );
  } catch (err) {
    process.stderr.write(
      `[substrate-contract] Decision emission failed for soul "${soulId}" (non-fatal): ${String(err)}\n`,
    );
  }
}

// ── Vendor-default regression check (AISDLC-540) ─────────────────────────────

/** Core source roots scanned for hardwired vendor defaults. */
export const VENDOR_SCAN_ROOTS = ['orchestrator/src', 'pipeline-cli/src'];

/**
 * Files allowed to spell the vendor default literally: the single seam, and
 * the Claude Code adapter layer (see docs/audits/2026-10-28-claude-coupling-audit.md).
 */
export const VENDOR_DEFAULT_ALLOWLIST = [
  'pipeline-cli/src/harness-defaults.ts',
  'orchestrator/src/defaults.ts',
  'pipeline-cli/src/usage/ingest-claude.ts',
  'pipeline-cli/src/runtime/shell-claude-p-spawner.ts',
  'orchestrator/src/cli/commands/mcp-setup.ts',
  'orchestrator/src/harness/adapters/claude-code.ts',
  'pipeline-cli/src/runtime/default-spawner.ts',
];

// A value default (`harness: 'claude-code'`, `harness = 'claude-code'`,
// `?? 'claude-code'`) that is not a type-union member (`'claude-code' | 'codex'`).
const VENDOR_DEFAULT_RE =
  /(?:\bharness\s*[:=]\s*|\?\?\s*)'claude-code'(?!\s*\|)|(?:\bclaudeBin(?:ary)?\s*[:=]\s*|\bbinary\s*(?:\?\?|:)\s*)'claude'/;

function listSourceFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name === 'dist' || name === '__tests__') continue;
      listSourceFiles(full, out);
    } else if (/\.(ts|mjs|js)$/.test(name) && !/\.test\.|\.d\.ts$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Fail on a hardwired `'claude-code'` default in core source outside the seam.
 * @param {string} repoRoot
 * @returns {Array<{file: string; line: number; text: string}>}
 */
export function findVendorDefaultViolations(repoRoot) {
  const violations = [];
  for (const root of VENDOR_SCAN_ROOTS) {
    for (const full of listSourceFiles(join(repoRoot, root))) {
      const rel = relative(resolve(repoRoot), full).split('\\').join('/');
      if (VENDOR_DEFAULT_ALLOWLIST.includes(rel)) continue;
      readFileSync(full, 'utf8')
        .split('\n')
        .forEach((text, i) => {
          if (VENDOR_DEFAULT_RE.test(text) && !/^\s*(\/\/|\*)/.test(text)) {
            violations.push({ file: rel, line: i + 1, text: text.trim() });
          }
        });
    }
  }
  return violations;
}

// ── CLI entry point ───────────────────────────────────────────────────────────

/**
 * Parse CLI arguments from process.argv.
 * @returns {{ repoRoot: string; contractsDir: string | undefined; tessellationPath: string | undefined; markerRegistryPath: string | undefined; baseRef: string | undefined; }}
 */
export function parseArgs(argv = process.argv.slice(2)) {
  let repoRoot = DEFAULT_REPO_ROOT;
  let contractsDir;
  let tessellationPath;
  let markerRegistryPath;
  let baseRef = process.env['AI_SDLC_SUBSTRATE_BASE_REF'] || undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--repo-root' && next) {
      repoRoot = resolve(next);
      i++;
    } else if (arg === '--contracts-dir' && next) {
      contractsDir = resolve(next);
      i++;
    } else if (arg === '--tessellation' && next) {
      tessellationPath = resolve(next);
      i++;
    } else if (arg === '--marker-registry' && next) {
      markerRegistryPath = resolve(next);
      i++;
    } else if (arg === '--base-ref' && next) {
      baseRef = next;
      i++;
    }
  }
  return { repoRoot, contractsDir, tessellationPath, markerRegistryPath, baseRef };
}

/**
 * Main entry point when invoked as a CLI.
 *
 * @param {string[]} [argv]
 * @returns {Promise<void>}
 */
export async function main(argv) {
  // Honour bypass env vars
  if (process.env['AI_SDLC_BYPASS_ALL_GATES'] === '1') {
    process.stderr.write('[substrate-contract] AI_SDLC_BYPASS_ALL_GATES=1 — skipping\n');
    return;
  }
  if (process.env['AI_SDLC_SKIP_SUBSTRATE_GATE'] === '1') {
    process.stderr.write('[substrate-contract] AI_SDLC_SKIP_SUBSTRATE_GATE=1 — skipping\n');
    return;
  }

  const args = parseArgs(argv);
  const vendorViolations = findVendorDefaultViolations(args.repoRoot);
  for (const v of vendorViolations) {
    process.stderr.write(
      `::error file=${v.file},line=${v.line}::hardwired 'claude-code' default; import DEFAULT_HARNESS from pipeline-cli/src/harness-defaults.ts (AISDLC-540)\n`,
    );
  }
  if (vendorViolations.length > 0) process.exitCode = 1;
  const result = runGate(args);

  if (result.coldStart) {
    process.stdout.write(
      '[substrate-contract] No substrate contracts found — cold-start (no-op)\n',
    );
    return;
  }

  process.stdout.write(
    `[substrate-contract] Checked ${result.contractsFound} contract(s). Failures: ${result.failures.length}\n`,
  );

  if (result.passed) {
    process.stdout.write('[substrate-contract] All assertions passed ✓\n');
    return;
  }

  // Report failures
  for (const failure of result.failures) {
    process.stderr.write(`::error::${failure.message}\n`);
    // Emit Decision for each failure
    emitDecision(failure, args.repoRoot);
  }

  process.stderr.write(
    `\n[substrate-contract] ${result.failures.length} assertion failure(s) detected.\n` +
      'Decision: substrate-structural-drift-detected (severity HIGH)\n' +
      'Correct the listed drift(s) before pushing. See RFC-0028 §4 for assertion details.\n',
  );
  process.exitCode = 1;
}

// Run when invoked directly (not imported as a module)
const isMain =
  process.argv[1] === fileURLToPath(import.meta.url) ||
  process.argv[1]?.endsWith('check-substrate-contract.mjs');
if (isMain) {
  main(process.argv.slice(2)).catch((err) => {
    process.stderr.write(`[substrate-contract] Unexpected error: ${String(err)}\n`);
    process.exitCode = 1;
  });
}
