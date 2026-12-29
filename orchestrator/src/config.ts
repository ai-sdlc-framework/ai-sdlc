/**
 * Loads and validates .ai-sdlc/ resource YAML files using the reference
 * implementation's schema validation.
 *
 * Unlike the dogfood config loader, this version does NOT import builder
 * functions — it performs pure YAML loading and validation only.
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  validateResource,
  lintDesignImperatives,
  createAdapterRegistry,
  scanLocalAdapters,
  type AnyResource,
  type Pipeline,
  type AgentRole,
  type QualityGate,
  type AutonomyPolicy,
  type AdapterBinding,
  type DesignSystemBinding,
  type DesignIntentDocument,
  type AdapterRegistry,
  type ResourceKind,
} from '@ai-sdlc/reference';
import { validateAccessibilityFloorInheritance } from './journey/accessibility-floor.js';

export interface AiSdlcConfig {
  /** Default pipeline (first Pipeline resource loaded; preserved for backward compat). */
  pipeline?: Pipeline;
  /**
   * All Pipeline resources found in the config directory. The dual-workflow setup
   * (RFC-0010 §11): one pipeline for the public GitHub-issue path (API-key billed),
   * another for the internal backlog path (subscription-billed). cli-watch picks
   * by name based on the issue ID prefix.
   */
  pipelines?: Pipeline[];
  agentRole?: AgentRole;
  qualityGate?: QualityGate;
  autonomyPolicy?: AutonomyPolicy;
  /** @deprecated Use `adapterBindings` instead. Returns the first binding if any exist. */
  adapterBinding?: AdapterBinding;
  /** All AdapterBinding resources found in the config directory. */
  adapterBindings?: AdapterBinding[];
  /** All DesignSystemBinding resources found in the config directory (RFC-0006). */
  designSystemBindings?: DesignSystemBinding[];
  /** All DesignIntentDocument resources found in the config directory (RFC-0008). */
  designIntentDocuments?: DesignIntentDocument[];
  adapterRegistry?: AdapterRegistry;
  /**
   * Per-file load issues collected during a non-fatal load. Each entry
   * is `{ file, error }` for a YAML file that failed to parse or
   * validate. Non-resource YAMLs (no `apiVersion`/`kind`) and DID→DSB
   * cross-reference failures are NOT recorded here — the former are
   * silently skipped, the latter throw outright.
   */
  warnings?: ConfigLoadWarning[];
}

export interface ConfigLoadWarning {
  file: string;
  error: string;
}

/** Resource kinds that allow only a single instance. Multi-instance kinds are excluded. */
const KIND_KEY: Record<
  Exclude<
    ResourceKind,
    | 'AdapterBinding'
    | 'DesignSystemBinding'
    | 'DesignIntentDocument'
    | 'Pipeline'
    // RFC-0011 Phase 1 (AISDLC-115.1): DorConfig has its own loader path
    // (`.ai-sdlc/dor-config.yaml`) — it is NOT loaded through the generic
    // config-directory walk, so it doesn't need a `KIND_KEY` mapping yet.
    | 'DorConfig'
    // RFC-0022 Phase 1 (AISDLC-322): CompliancePosture has its own loader path
    // (`.ai-sdlc/compliance.yaml`) — it is NOT loaded through the generic
    // config-directory walk, so it doesn't need a `KIND_KEY` mapping here.
    | 'CompliancePosture'
    // Judgment layer config has its own loader (`loadJudgmentConfig` in
    // `@ai-sdlc/reference`, base-ref read) — not part of the directory walk.
    | 'JudgmentConfig'
    // Capabilities declaration has its own base-ref loader (`loadRequiredCapabilities`).
    | 'CapabilitiesConfig'
  >,
  keyof AiSdlcConfig
> = {
  AgentRole: 'agentRole',
  QualityGate: 'qualityGate',
  AutonomyPolicy: 'autonomyPolicy',
};

/**
 * Load all YAML files from the given directory, validate each against
 * the AI-SDLC JSON Schema, and return typed resources keyed by kind.
 */
export function loadConfig(configDir: string): AiSdlcConfig {
  const dir = resolve(configDir);

  if (!existsSync(dir)) {
    return {};
  }

  const files = readdirSync(dir).filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'));

  const config: AiSdlcConfig = {};
  const warnings: ConfigLoadWarning[] = [];

  for (const file of files) {
    let doc: unknown;
    try {
      const raw = readFileSync(resolve(dir, file), 'utf-8');
      doc = parseYaml(raw);
    } catch (err) {
      // Malformed YAML — record and continue. One bad file should not
      // poison the rest of the config (forward-looking YAMLs in active
      // adoption are common).
      warnings.push({ file, error: `parse error: ${(err as Error).message}` });
      continue;
    }

    // Skip non-resource YAML files (review-exemplars.yaml, manifest.yaml, etc.)
    // AI-SDLC resources always have an apiVersion field.
    if (!doc || typeof doc !== 'object' || !('apiVersion' in doc) || !('kind' in doc)) {
      continue;
    }

    const result = validateResource(doc);
    if (result.skipped) {
      // `PrLifecycle` (RFC-0054) is read by its own loader in pipeline-cli.
      if ((doc as { kind?: unknown }).kind === 'PrLifecycle') continue;
      // AISDLC-265 PR #474 review fix: skipped kinds get an INFO-level warning
      // entry so typo'd canonical kinds (e.g. `kind: AutonomyPolcy` instead of
      // `AutonomyPolicy`) don't silently disappear. The legitimate loader-private
      // kinds (MaintainersList, SoulTrackMap) appear in this list too, but
      // operators can recognise them and ignore — the dangerous case before the
      // fix was a silent drop with NO surface, which let security-relevant
      // misconfigurations (typo'd AutonomyPolicy → no policy loaded → permissive
      // defaults) ship undetected. See docs/operations/schema-extensions.md.
      const docKind = (doc as { kind?: unknown }).kind;
      const kindStr = typeof docKind === 'string' ? docKind : String(docKind);
      warnings.push({
        file,
        error: `unknown kind '${kindStr}' — skipped (loader-private convention or typo of canonical kind?)`,
      });
      continue;
    }
    if (!result.valid) {
      const msgs = (result.errors ?? []).map((e) => `${e.path}: ${e.message}`).join('; ');
      // Forward-looking schemas are common during incremental adoption
      // (RFC-0008 §A.4 readers landing in phases). Record + skip rather
      // than throw — callers see the warning, the rest of the config
      // (the parts that DO validate) continues to drive admission.
      warnings.push({ file, error: `validation failed: ${msgs}` });
      continue;
    }

    const resource = result.data as AnyResource;
    if (resource.kind === 'AdapterBinding') {
      (config.adapterBindings ??= []).push(resource as AdapterBinding);
    } else if (resource.kind === 'DesignSystemBinding') {
      (config.designSystemBindings ??= []).push(resource as DesignSystemBinding);
    } else if (resource.kind === 'DesignIntentDocument') {
      const did = resource as DesignIntentDocument;
      (config.designIntentDocuments ??= []).push(did);
      for (const advisory of lintDesignImperatives(did)) {
        warnings.push({ file, error: `advisory: ${advisory.message}` });
      }
    } else if (resource.kind === 'Pipeline') {
      warnStagesDeprecated(file, resource as Pipeline);
      (config.pipelines ??= []).push(resource as Pipeline);
      // Backward-compat: `config.pipeline` (singular) = the canonical one.
      // Prefer the file literally named `pipeline.yaml` (the default workflow).
      // Fall back to the first loaded otherwise.
      if (file === 'pipeline.yaml' || file === 'pipeline.yml' || !config.pipeline) {
        config.pipeline = resource as Pipeline;
      }
    } else {
      const key = KIND_KEY[resource.kind];
      if (key) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (config as any)[key] = resource;
      }
    }
  }

  if (warnings.length > 0) {
    config.warnings = warnings;
  }

  // Backward compat: set adapterBinding to the first binding
  if (config.adapterBindings?.length) {
    config.adapterBinding = config.adapterBindings[0];
  }

  // RFC-0008: validate DID → DSB cross-references
  if (config.designIntentDocuments?.length) {
    validateDesignIntentDocumentReferences(config);
    // RFC-0027: a soul or journey must not lower a parent accessibility floor.
    const violations = validateAccessibilityFloorInheritance(config.designIntentDocuments);
    if (violations.length > 0) {
      throw new Error(
        `Accessibility floor inheritance validation failed:\n${violations
          .map((v) => `  ${v.kind}: ${v.message}`)
          .join('\n')}`,
      );
    }
  }

  return config;
}

let stagesWarned = false;

/**
 * RFC-0056 phase 3 (AISDLC-993): `spec.stages` and `stages[].condition` are deprecated for one
 * release (pipeline-cli never executed them). Logs ONE warning per process, however many
 * pipelines or stages set them.
 */
function warnStagesDeprecated(file: string, pipeline: Pipeline): void {
  if (stagesWarned) return;
  const stages = (pipeline.spec as { stages?: Array<{ condition?: unknown }> }).stages;
  if (!Array.isArray(stages) || stages.length === 0) return;
  stagesWarned = true;
  const withCondition = stages.some((st) => st.condition !== undefined);
  console.warn(
    `[ai-sdlc] deprecated: ${file} sets spec.stages${withCondition ? ' (and stages[].condition)' : ''}; ` +
      'pipeline-cli never executed it and the Workflow document (.ai-sdlc/workflow.yaml, RFC-0056) ' +
      'replaces it. It is accepted for one release, then removed.',
  );
}

/** Test seam: forget that the deprecation warning was already logged. */
export function resetStagesDeprecationWarning(): void {
  stagesWarned = false;
}

/**
 * Validate that every DesignIntentDocument's `spec.designSystemRef.name`
 * resolves to a loaded DesignSystemBinding. Namespace match is required
 * only when both resources declare a namespace (RFC-0008 §4.5).
 *
 * Unidirectional: DID → DSB. DesignSystemBinding surface is not modified.
 */
export function validateDesignIntentDocumentReferences(config: AiSdlcConfig): void {
  const dids = config.designIntentDocuments ?? [];
  const dsbs = config.designSystemBindings ?? [];
  const unresolved: string[] = [];

  for (const did of dids) {
    const targetName = did.spec.designSystemRef.name;
    const targetNamespace = did.spec.designSystemRef.namespace;
    const match = dsbs.find((dsb) => {
      if (dsb.metadata.name !== targetName) return false;
      if (targetNamespace && dsb.metadata.namespace && dsb.metadata.namespace !== targetNamespace) {
        return false;
      }
      return true;
    });

    if (!match) {
      const nsSuffix = targetNamespace ? `/${targetNamespace}` : '';
      unresolved.push(
        `  DesignIntentDocument "${did.metadata.name}" references "${targetName}${nsSuffix}" which does not resolve to any loaded DesignSystemBinding`,
      );
    }
  }

  if (unresolved.length > 0) {
    throw new Error(
      `DID → DesignSystemBinding reference validation failed:\n${unresolved.join('\n')}`,
    );
  }
}

/**
 * Async variant of loadConfig that also scans for local adapter plugins.
 */
export async function loadConfigAsync(configDir: string): Promise<AiSdlcConfig> {
  const config = loadConfig(configDir);
  const registry = createAdapterRegistry();

  try {
    const scan = await scanLocalAdapters({ basePath: join(configDir, 'adapters') });
    for (const m of scan.adapters) registry.register(m);
  } catch {
    /* no adapters dir — fine */
  }

  return { ...config, adapterRegistry: registry };
}
