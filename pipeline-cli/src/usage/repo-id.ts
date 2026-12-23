/**
 * The repository identity lives in the reference package, so the shared log can use it
 * (AISDLC-1691). This re-export keeps the pipeline-cli import path.
 *
 * @module usage/repo-id
 */

export {
  gitEnv,
  legacyNote,
  normalizeRemoteUrl,
  repoIdFor,
  resolveRepoFilter,
  selectByRepo,
  type RepoIdentity,
  type RepoSelection,
} from '@ai-sdlc/reference/log';
