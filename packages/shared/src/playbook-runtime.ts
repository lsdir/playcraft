import type {
  ConnectorConfig,
  ConnectorSchemas,
  ConnectorType,
} from "./connector.js";
import type { PlaybookExecutorInfo } from "./playbook-execution.js";

export const PLAYBOOK_RUNTIME_MODES = [
  "queue",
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

export const MAX_PLAYBOOK_CALL_DEPTH = 12;
export const MAX_PLAYBOOK_CALLS = 50;
export const MAX_CONNECTOR_CALLS = 50;

export const ALLOWED_NODE_BUILTINS = [
  "node:assert",
  "node:assert/strict",
  "node:buffer",
  "node:crypto",
  "node:path",
  "node:querystring",
  "node:stream",
  "node:string_decoder",
  "node:timers",
  "node:timers/promises",
  "node:url",
  "node:util",
  "node:zlib",
] as const;

export type PlaybookExecutionErrorCode =
  | "TIMEOUT"
  | "OOM"
  | "SYNTAX_ERROR"
  | "RUNTIME_ERROR"
  | "ABORTED"
  | "RUNNER_UNAVAILABLE"
  | "INVALID_OUTPUT"
  | "PLAYBOOK_MAX_DEPTH_EXCEEDED"
  | "MODEL_UNAVAILABLE"
  | "MODEL_CALL_FAILED";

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

export interface ResolvedPlaybookDependency {
  readonly alias: string;
  readonly playbookId: string;
  readonly playbookVersionId: string;
  readonly inputSchema?: Record<string, unknown>;
  readonly outputSchema?: Record<string, unknown>;
}

export interface PlaybookCallHandle {
  call(input?: Record<string, unknown>): Promise<unknown>;
}

export interface ResolvedPlaybookModel {
  readonly alias: string;
  readonly providerId: string;
  readonly modelId: string;
}

export interface PlaybookModelMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface PlaybookModelChatRequest {
  readonly prompt?: string;
  readonly system?: string;
  readonly messages?: readonly PlaybookModelMessage[];
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly outputSchema?: Record<string, unknown>;
}

export interface PlaybookModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
}

export interface PlaybookModelChatResponse {
  readonly text: string;
  readonly object?: Record<string, unknown>;
  readonly usage: PlaybookModelUsage;
}

export interface PlaybookModelHandle {
  chat(request: PlaybookModelChatRequest): Promise<PlaybookModelChatResponse>;
}

export interface PlaybookVariableHandle {
  get(key: string): string | undefined;
  getAll(): Readonly<Record<string, string>>;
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
  /** Resolved tenant variables grouped by app code (`ctx.variable(appCode).get(key)`). */
  readonly variables?: Readonly<
    Record<string, Readonly<Record<string, string>>>
  >;
  /** Encrypted variable plaintexts to redact from execution logs and errors. */
  readonly secretValues?: readonly string[];
  /** Resolved connector snapshots authorized and bound to this playbook version. */
  readonly resolvedConnectors?: readonly ResolvedPlaybookConnector[];
  /** Resolved child playbook dependencies bound to this playbook version. */
  readonly resolvedPlaybooks?: readonly ResolvedPlaybookDependency[];
  /** Resolved tenant model bindings authorized for this playbook version. */
  readonly resolvedModels?: readonly ResolvedPlaybookModel[];
  /** Current nesting depth (0 for top-level invocations). */
  readonly callDepth?: number;
  /** Internal control-plane callback URL for child playbook invocations. */
  readonly callbackUrl?: string;
  /** Internal control-plane callback URL for tenant model invocations. */
  readonly llmCallbackUrl?: string;
  /** Stateless HMAC token authorizing internal callbacks for this invocation. */
  readonly callbackToken?: string;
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

export type RuntimeNodeStatus = "ready" | "saturated" | "draining";

export interface RuntimeNodeSnapshot {
  readonly nodeId: string;
  readonly hostname: string;
  readonly ip?: string;
  readonly maxConcurrency: number;
  readonly activeCount: number;
  readonly availableSlots: number;
  readonly interactiveMaxConcurrency: number;
  readonly interactiveActiveCount: number;
  readonly status: RuntimeNodeStatus;
  readonly startedAt: string;
  readonly updatedAt: string;
}

export interface RuntimeCapacitySummary {
  readonly onlineNodes: number;
  readonly totalSlots: number;
  readonly activeSlots: number;
  readonly availableSlots: number;
  readonly queuedJobs: number;
  readonly interactiveTotalSlots: number;
  readonly interactiveActiveSlots: number;
  readonly interactiveQueuedJobs: number;
}

export interface PlaybookRuntimeHealth {
  readonly ok: boolean;
  readonly mode: PlaybookRuntimeMode;
  readonly detail?: string;
  readonly capacity?: RuntimeCapacitySummary;
  readonly nodes?: readonly RuntimeNodeSnapshot[];
}

/**
 * Standard context injected into `export async function execute(input, ctx)`
 * inside every Playbook runtime environment.
 */
export interface PlaybookExecutionContext {
  readonly tenantId: string;
  readonly invocationId: string;
  readonly signal: AbortSignal;
  log(level: PlaybookLogLevel, message: string, data?: unknown): void;
  variable(appCode: string): PlaybookVariableHandle;
  connector(alias: string): PlaybookConnectorHandle;
  playbook(alias: string): PlaybookCallHandle;
  model(ref: string): PlaybookModelHandle;
}
