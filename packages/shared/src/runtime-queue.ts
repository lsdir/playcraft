import type { HttpConnectorConfig } from "./connector.js";
import type { PlaybookExecutorInfo } from "./playbook-execution.js";
import type {
  PlaybookExecutionRequest,
  PlaybookExecutionResult,
} from "./playbook-runtime.js";

export const RUNTIME_QUEUE_NAMES = {
  playbooks: "pc-runtime-playbooks",
  interactive: "pc-runtime-interactive",
  events: "pc-runtime-events",
} as const;

export const RUNTIME_REDIS_KEYS = {
  cancelChannel: "pc:runtime:cancel",
  cancelFlagPrefix: "pc:runtime:cancel:",
  nodeHeartbeatPrefix: "pc:runtime:nodes:",
} as const;

export const DEFAULT_RUNTIME_MAX_CONCURRENCY = 20;
export const DEFAULT_RUNTIME_INTERACTIVE_CONCURRENCY = 20;
export const DEFAULT_RUNTIME_MAX_TIMEOUT_MS = 60 * 60 * 1000;
export const DEFAULT_PLAYBOOK_TIMEOUT_MS = 30_000;
export const RUNTIME_HEARTBEAT_INTERVAL_MS = 5_000;
export const RUNTIME_HEARTBEAT_TTL_SECONDS = 15;
export const RUNTIME_CANCEL_FLAG_TTL_SECONDS = 300;

export type RuntimeTaskJobData =
  | {
      readonly kind: "playbook";
      readonly request: PlaybookExecutionRequest;
      /**
       * When true, Runtime emits `started` and `finished` events to the
       * control-plane event queue (`pc-runtime-events`) for durable DB updates.
       */
      readonly emitEvents: boolean;
    }
  | {
      readonly kind: "connector_test";
      readonly config: HttpConnectorConfig;
      readonly params: Record<string, unknown>;
    };

export interface RuntimeConnectorTestResult {
  readonly ok: boolean;
  readonly status?: number;
  readonly durationMs: number;
  readonly originCheck: "passed" | "blocked";
  readonly message?: string;
  readonly contentType?: string;
  readonly body?: unknown;
}

export type RuntimeTaskJobResult =
  | PlaybookExecutionResult
  | RuntimeConnectorTestResult;

export type RuntimeExecutionEvent =
  | {
      readonly type: "started";
      readonly invocationId: string;
      readonly tenantId: string;
      readonly executor: PlaybookExecutorInfo;
      readonly startedAt: string;
    }
  | {
      readonly type: "finished";
      readonly invocationId: string;
      readonly tenantId: string;
      readonly result: PlaybookExecutionResult;
      readonly finishedAt: string;
    };
