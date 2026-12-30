// Generated from ai-sdlc-plugin/hooks/hierarchy/work-item-id.ts by ai-sdlc-plugin/scripts/generate-codex-plugin.mjs. Do not edit.
// Mirror of `WORK_ITEM_ID_SOURCE` in pipeline-cli/src/dispatch/work-item-id.ts (RFC-0065 OQ-1, AISDLC-1877):
// the hooks module cannot import that package. mods/tests/hierarchy-work-item-id.test.ts keeps the two equal.
export const WORK_ITEM_ID_SOURCE = String.raw`(?:(?:JIRA|LINEAR)-[A-Z][A-Z0-9]*-\d+|[A-Z][A-Z0-9]*-\d+(?:\.\d+)*)`;
