import type { PageQuery } from "./admin.js";
import type { PlaybookExecutionLog } from "./playbook-runtime.js";

export const PLAYBOOK_EXECUTION_STATUSES = [
  "created",
  "pending",
  "running",
  "cancelling",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type PlaybookExecutionStatus =
  (typeof PLAYBOOK_EXECUTION_STATUSES)[number];

export const PLAYBOOK_EXECUTION_TERMINAL_STATUSES = [
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type PlaybookExecutionTerminalStatus =
  (typeof PLAYBOOK_EXECUTION_TERMINAL_STATUSES)[number];

export function isPlaybookExecutionTerminal(
  status: PlaybookExecutionStatus,
): status is PlaybookExecutionTerminalStatus {
  return (
    status === "succeeded" || status === "failed" || status === "cancelled"
  );
}

export interface PlaybookInvocationAccepted {
  readonly executionId: string;
  readonly traceId: string;
  readonly status: PlaybookExecutionStatus;
  readonly createdAt: string;
}

export const PLAYBOOK_EXECUTION_SOURCES = [
  "test_run",
  "api",
  "schedule",
] as const;
export type PlaybookExecutionSource =
  (typeof PLAYBOOK_EXECUTION_SOURCES)[number];

export const PLAYBOOK_TRIGGER_TYPES = [
  "schedule",
  "app_credential",
  "user",
  "playbook",
] as const;
export type PlaybookTriggerType = (typeof PLAYBOOK_TRIGGER_TYPES)[number];

export interface PlaybookExecutorInfo {
  readonly hostname: string;
  readonly ip?: string;
}

export interface ListPlaybookExecutionsQuery extends PageQuery {
  playbookId?: string;
  versionId?: string;
  traceId?: string;
  status?: PlaybookExecutionStatus;
  source?: PlaybookExecutionSource;
  triggerType?: PlaybookTriggerType;
  triggerId?: string;
  keyword?: string;
  from?: string;
  to?: string;
}

export interface PlaybookExecutionItem {
  id: string;
  traceId: string;
  parentExecutionId: string | null;
  playbookId: string;
  playbookCode: string;
  playbookName: string;
  versionId: string | null;
  versionNumber: number | null;
  source: PlaybookExecutionSource;
  status: PlaybookExecutionStatus;
  errorCode: string | null;
  errorMessage: string;
  executor: PlaybookExecutorInfo | null;
  durationMs: number | null;
  credentialId?: string | null;
  triggerType?: PlaybookTriggerType | null;
  triggerId?: string | null;
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface PlaybookExecutionDetail extends PlaybookExecutionItem {
  input: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  logs: PlaybookExecutionLog[];
}
