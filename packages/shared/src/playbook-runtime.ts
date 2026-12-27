import type {
  ConnectorConfig,
  ConnectorSchemas,
  ConnectorType,
} from "./connector.js";
import type { PlaybookExecutorInfo } from "./playbook-execution.js";

export const PLAYBOOK_RUNTIME_MODES = [
  "subprocess",
  "http",
  "docker",
  "k8s",
] as const;
export type PlaybookRuntimeMode = (typeof PLAYBOOK_RUNTIME_MODES)[number];

export type PlaybookLogLevel = "info" | "warn" | "error";

export interface PlaybookExecutionLog {
  readonly timestamp: string;
  readonly level: PlaybookLogLevel;
  readonly message: string;
  readonly data?: unknown;
}

export type PlaybookExecutionErrorCode =
  | "TIMEOUT"
  | "OOM"
  | "SYNTAX_ERROR"
  | "RUNTIME_ERROR"
  | "ABORTED"
  | "RUNNER_UNAVAILABLE"
  | "INVALID_OUTPUT";

export interface PlaybookExecutionError {
  readonly code: PlaybookExecutionErrorCode;
  readonly message: string;
  readonly stack?: string;
}

export interface ResolvedPlaybookConnector {
  readonly alias: string;
  readonly type: ConnectorType;
  readonly config: ConnectorConfig;
  readonly schemas?: ConnectorSchemas;
}

export interface PlaybookConnectorHandle {
  call(params?: Record<string, unknown>): Promise<unknown>;
}

/**
 * Standard execution request passed from the control plane (`apps/api`)
 * to any runtime backend (`subprocess`, `docker`, `k8s`, etc.).
 */
export interface PlaybookExecutionRequest {
  readonly invocationId: string;
  readonly traceId?: string;
  readonly parentExecutionId?: string;
  readonly tenantId: string;
  readonly sourceCode: string;
  readonly input: Record<string, unknown>;
  readonly timeoutMs: number;
  readonly memoryLimitMb?: number;
  /** Explicit non-secret env vars allowed inside the execution context. */
  readonly env?: Readonly<Record<string, string>>;
  /** Resolved connector snapshots authorized and bound to this playbook version. */
  readonly resolvedConnectors?: readonly ResolvedPlaybookConnector[];
}

/**
 * Standard execution result returned by any runtime backend.
 */
export interface PlaybookExecutionResult {
  readonly invocationId: string;
  readonly traceId?: string;
  readonly ok: boolean;
  readonly output: Record<string, unknown> | null;
  readonly logs: readonly PlaybookExecutionLog[];
  readonly executor?: PlaybookExecutorInfo;
  readonly durationMs: number;
  readonly error?: PlaybookExecutionError;
}

export interface PlaybookRunnerCapabilities {
  readonly mode: PlaybookRuntimeMode;
  readonly isolationLevel: "process" | "container" | "cluster";
  readonly supportsNetworkPolicy: boolean;
  readonly supportsHardMemoryLimit: boolean;
}

export interface PlaybookRuntimeHealth {
  readonly ok: boolean;
  readonly mode: PlaybookRuntimeMode;
  readonly detail?: string;
}

/**
 * Standard context injected into `export async function execute(input, ctx)`
 * inside every Playbook runtime environment.
 */
export interface PlaybookExecutionContext {
  readonly tenantId: string;
  readonly invocationId: string;
  readonly env: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
  log(level: PlaybookLogLevel, message: string, data?: unknown): void;
  connector(alias: string): PlaybookConnectorHandle;
}
