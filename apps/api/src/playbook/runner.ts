import type {
  HttpConnectorConfig,
  PlaybookExecutionRequest,
  PlaybookExecutionResult,
  PlaybookRunnerCapabilities,
  PlaybookRuntimeHealth,
  RuntimeConnectorTestResult,
  RuntimeExecutionEvent,
} from "@pc/shared";

export type PlaybookExecutionPool = "playbooks" | "interactive";

export type PlaybookCancelOutcome =
  | "removed"
  | "signaled"
  | "already_completed"
  | "not_found";

export interface PlaybookSubmitOptions {
  readonly pool?: PlaybookExecutionPool;
}

export interface PlaybookRunOptions {
  /** Optional abort signal triggered by caller cancellation or shutdown. */
  readonly signal?: AbortSignal;
  /** Target worker pool (defaults to "interactive" for nested subcalls). */
  readonly pool?: PlaybookExecutionPool;
  /** Whether runtime should emit durable started/finished lifecycle events. */
  readonly emitEvents?: boolean;
  /** Invoked as soon as the task has been persisted onto the async queue. */
  readonly onQueued?: () => Promise<void> | void;
}

export interface ConnectorRuntimeExecutor {
  runConnectorTest(
    config: HttpConnectorConfig,
    params: Record<string, unknown>,
    options?: { readonly signal?: AbortSignal },
  ): Promise<RuntimeConnectorTestResult>;
}

export interface PlaybookRuntimeEventHandlers {
  readonly onExecutionEvent?: (event: RuntimeExecutionEvent) => Promise<void>;
  readonly onJobFailed?: (
    invocationId: string,
    reason: string,
  ) => Promise<void>;
}

/**
 * Control-plane abstraction over Playbook execution runtimes.
 *
 * Implementations (`BullMqPlaybookRunner`, `InMemoryPlaybookRunner`, etc.)
 * encapsulate queue dispatch, cancellation, capacity observability, and
 * transport so `PlaybookService` stays decoupled from runtime topology.
 */
export interface PlaybookRunner {
  readonly capabilities: PlaybookRunnerCapabilities;
  /** Fire-and-forget async dispatch; runtime emits lifecycle events back. */
  submit?(
    request: PlaybookExecutionRequest,
    options?: PlaybookSubmitOptions,
  ): Promise<void>;
  /** Enqueue and await completion (used for nested subcalls and /test). */
  run(
    request: PlaybookExecutionRequest,
    options?: PlaybookRunOptions,
  ): Promise<PlaybookExecutionResult>;
  /** Cancel a pending or in-flight execution. */
  cancel?(executionId: string): Promise<PlaybookCancelOutcome>;
  /** Optionally attach lifecycle event handlers before starting. */
  setEventHandlers?(handlers: PlaybookRuntimeEventHandlers): void;
  start?(): Promise<void>;
  close?(): Promise<void>;
  healthCheck(): Promise<PlaybookRuntimeHealth>;
}
