import type { PageQuery } from "./admin.js";
import type { ConnectorType } from "./connector.js";

export const PLAYBOOK_STATUSES = ["draft", "published", "disabled"] as const;
export type PlaybookStatus = (typeof PLAYBOOK_STATUSES)[number];

export interface ModelRef {
  providerId: string;
  modelId: string;
}

export type PlaybookIcon =
  | { type: "emoji"; value: string; bg: string }
  | { type: "image"; key: string };

export interface PlaybookSchemas {
  input: Record<string, unknown>;
  output: Record<string, unknown>;
}

export interface PlaybookTestCase {
  id: string;
  name: string;
  input: Record<string, unknown>;
  expectedOutput: Record<string, unknown>;
}

export interface PlaybookConnectorBinding {
  alias: string;
  connectorId: string;
  connectorVersionId: string;
  connectorCode?: string;
  connectorName?: string;
  connectorVersion?: number;
  type?: ConnectorType;
}

export interface PlaybookDraft {
  sop: string;
  schemas: PlaybookSchemas;
  testCases: PlaybookTestCase[];
  sourceCode: string;
  generateModel: ModelRef | null;
  executeModel: ModelRef | null;
  connectors?: PlaybookConnectorBinding[];
}

export interface PlaybookReference {
  code: string;
  name: string;
  versionNumber: number;
}

export type AdmissionGateStepKey =
  | "analyze_refs"
  | "generate_code"
  | "static_check"
  | "run_tests"
  | "review_optimize"
  | "final_gate";

export interface AdmissionGateStep {
  key: AdmissionGateStepKey;
  status: "pending" | "running" | "passed" | "skipped" | "failed";
  detail?: string;
}

export type AutopilotStageKey =
  | "sop_check"
  | "schema"
  | "tests"
  | "code"
  | "verify";

export type AutopilotStageStatus =
  | "pending"
  | "running"
  | "repairing"
  | "passed"
  | "failed";

export interface AutopilotStageState {
  key: AutopilotStageKey;
  status: AutopilotStageStatus;
  attempts: number;
  detail?: string;
}

export interface PlaybookAutopilotRequest {
  sop?: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  testCases?: PlaybookTestCase[];
  model?: ModelRef | null;
  preserveExistingSchema?: boolean;
  preserveExistingTests?: boolean;
  maxRepairAttempts?: number;
}

export interface PlaybookAutopilotResult {
  playbook: PlaybookDetail;
  stages: AutopilotStageState[];
  passed: boolean;
  summary: string;
}

export interface PlaybookVersionItem {
  id: string;
  versionNumber: number;
  isActive?: boolean;
  sop: string;
  code: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  testCases?: PlaybookTestCase[];
  connectors?: PlaybookConnectorBinding[];
  generateModel?: ModelRef | null;
  executeModel?: ModelRef | null;
  changelog: string;
  createdBy: string;
  createdAt: string;
}

export interface PlaybookItem {
  id: string;
  code: string;
  name: string;
  description: string;
  iconUrl?: string | null;
  icon?: PlaybookIcon | null;
  status: PlaybookStatus;
  publishedVersionId: string | null;
  publishedVersionNumber: number | null;
  hasUnpublishedChanges: boolean;
  createdBy?: string;
  updatedBy?: string;
  updatedAt: string;
  createdAt: string;
}

export interface PlaybookDetail extends PlaybookItem {
  sop: string;
  testCases: PlaybookTestCase[];
  connectors?: PlaybookConnectorBinding[];
  references: PlaybookReference[];
  generateModel: ModelRef | null;
  executeModel: ModelRef | null;
  draftCode: string;
  draftInputSchema: Record<string, unknown>;
  draftOutputSchema: Record<string, unknown>;
  versions: PlaybookVersionItem[];
}

export interface ListPlaybooksQuery extends PageQuery {
  keyword?: string;
  status?: PlaybookStatus;
}

export interface CreatePlaybookRequest {
  code: string;
  name: string;
  description?: string;
  iconUrl?: string | null;
  icon?: PlaybookIcon | null;
}

export interface UpdatePlaybookDraftRequest {
  name?: string;
  description?: string;
  iconUrl?: string | null;
  icon?: PlaybookIcon | null;
  sop?: string;
  testCases?: PlaybookTestCase[];
  connectors?: PlaybookConnectorBinding[];
  references?: PlaybookReference[];
  generateModel?: ModelRef | null;
  executeModel?: ModelRef | null;
  draftCode?: string;
  draftInputSchema?: Record<string, unknown>;
  draftOutputSchema?: Record<string, unknown>;
}

export interface PublishPlaybookRequest {
  changelog?: string;
}

export interface StaticCheckIssue {
  severity: "error" | "warning";
  line?: number;
  column?: number;
  rule: string;
  message: string;
}

export interface StaticCheckResult {
  ok: boolean;
  issues: StaticCheckIssue[];
}

export type PlaybookAiScope = "sop" | "schema" | "tests" | "code";
export type PlaybookAiRole = "user" | "assistant";

export interface PlaybookAiMessageMetadata {
  providerId?: string;
  modelId?: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  durationMs?: number;
}

export interface PlaybookAiMessageItem {
  id: string;
  scope: PlaybookAiScope;
  role: PlaybookAiRole;
  content: string;
  metadata?: PlaybookAiMessageMetadata | null;
  createdBy: string;
  createdAt: string;
}
