/**
 * AgentRunner abstraction — decouples agent invocation from execution environment.
 * The ClaudeCodeRunner is the initial implementation; swap to
 * Codespaces / devcontainers by implementing this interface.
 */

import type { AgentMemory } from '@ai-sdlc/reference';
import type { CodebaseContext } from '../analysis/types.js';

export interface AgentContext {
  issueId: string;
  /** @deprecated Use `issueId` instead. Populated for numeric IDs only. */
  issueNumber?: number;
  issueTitle: string;
  issueBody: string;
  workDir: string;
  branch: string;
  constraints: {
    /** Warning-level file-count guideline; undefined means no limit (AISDLC-1478). */
    maxFilesPerChange?: number;
    requireTests: boolean;
    blockedPaths: string[];
    /** Maximum budget in USD for a single agent run (SDK runner only). */
    maxBudgetUsd?: number;
    /** Maximum number of tool-call turns (SDK runner only). */
    maxTurns?: number;
    /** Shell command patterns the agent is forbidden from executing. */
    blockedActions?: string[];
  };
  /** CI failure logs, populated only during fix-CI retries. */
  ciErrors?: string;
  /** Review findings from PR reviews, populated only during fix-review retries. */
  reviewFindings?: string;
  /** Agent memory for long-term/episodic recall. */
  memory?: AgentMemory;
  /** Override the default tool allowlist for the agent subprocess. */
  allowedTools?: string[];
  /** Timeout in milliseconds for the agent subprocess (default 300000). */
  timeoutMs?: number;
  /** Override the default model for this agent invocation. */
  model?: string;
  /** Codebase context for intelligent agent prompting. */
  codebaseContext?: CodebaseContext;
  /** Enriched episodic context from prior runs. */
  episodicContext?: string;
  /** Lint command for agent prompt (e.g., `npm run lint`). */
  lintCommand?: string;
  /** Format command for agent prompt (e.g., `npm run format`). */
  formatCommand?: string;
  /** Typecheck command for agent prompt (e.g., `pnpm build`). */
  typecheckCommand?: string;
  /** Commit message template with `{issueNumber}` and `{issueTitle}` placeholders. */
  commitMessageTemplate?: string;
  /** Co-author line for commits. */
  commitCoAuthor?: string;
  /** OpenShell sandbox ID — when set, the runner spawns the agent inside this sandbox. */
  sandboxId?: string;
  /** Progress callback — called with streaming events as the agent works. */
  onProgress?: (event: AgentProgressEvent) => void;
}

/** Streaming progress event emitted by the agent runner. */
export interface AgentProgressEvent {
  /** Event type. */
  type: 'tool_start' | 'tool_end' | 'text' | 'error' | 'cost';
  /** Tool name (for tool_start/tool_end events). */
  tool?: string;
  /** File path or resource being acted on. */
  file?: string;
  /** Short description of what's happening. */
  message?: string;
  /** Cost in USD so far (for cost events). */
  costUsd?: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  model: string;
}

export interface AgentResult {
  success: boolean;
  filesChanged: string[];
  summary: string;
  error?: string;
  /** Token usage parsed from the agent subprocess. */
  tokenUsage?: TokenUsage;
  /**
   * Bytes of the child's buffered output dropped because it exceeded the
   * runner output cap (AISDLC-1396); the runner kept the tail. Absent when
   * nothing was dropped.
   */
  outputTruncatedBytes?: number;
}

export interface AgentRunner {
  run(context: AgentContext): Promise<AgentResult>;
}
