import type { PageQuery } from "./admin.js";
import type { AgentBuildJobSummary } from "./agent-build.js";
import type { ConnectorType } from "./connector.js";
import type { PlaybookExecutionLog } from "./playbook-runtime.js";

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

export interface PlaybookDependencyBinding {
  alias: string;
  playbookId: string;
  playbookVersionId: string;
  playbookCode?: string;
  playbookName?: string;
  playbookVersion?: number;
}

export interface PlaybookModelBinding {
  alias: string;
  providerId: string;
  modelId: string;
  providerCode?: string;
  providerName?: string;
  modelName?: string;
}

export function formatPlaybookModelAlias(
  modelId: string,
  providerCode: string,
): string {
  return `${modelId}@${providerCode}`;
}

export interface PlaybookVersionDependencies {
  connectors: PlaybookConnectorBinding[];
  playbooks: PlaybookDependencyBinding[];
  models?: PlaybookModelBinding[];
}

export interface PlaybookDraft {
  sop: string;
  schemas: PlaybookSchemas;
  testCases: PlaybookTestCase[];
  sourceCode: string;
  generateModel: ModelRef | null;
  connectors?: PlaybookConnectorBinding[];
  playbooks?: PlaybookDependencyBinding[];
  models?: PlaybookModelBinding[];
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
  playbooks?: PlaybookDependencyBinding[];
  models?: PlaybookModelBinding[];
  generateModel?: ModelRef | null;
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
  latestBuildJob?: AgentBuildJobSummary | null;
}

export interface PlaybookDetail extends PlaybookItem {
  sop: string;
  testCases: PlaybookTestCase[];
  connectors?: PlaybookConnectorBinding[];
  playbooks?: PlaybookDependencyBinding[];
  models?: PlaybookModelBinding[];
  references: PlaybookReference[];
  generateModel: ModelRef | null;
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
  playbooks?: PlaybookDependencyBinding[];
  models?: PlaybookModelBinding[];
  references?: PlaybookReference[];
  generateModel?: ModelRef | null;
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

export interface PlaybookVerifyCaseResult {
  id: string;
  name: string;
  passed: boolean;
  durationMs: number;
  actualOutput?: Record<string, unknown> | null;
  expectedOutput?: Record<string, unknown>;
  errorMessage?: string;
}

export interface PlaybookVerifyResult {
  ok: boolean;
  staticCheck: StaticCheckResult;
  testResults: PlaybookVerifyCaseResult[];
  logs: PlaybookExecutionLog[];
}

export type PlaybookAiScope = "sop" | "schema" | "tests" | "code";
export type PlaybookAiRole = "user" | "assistant";

export interface PlaybookAiMention {
  kind: "connector" | "playbook" | "model";
  id: string;
  code: string;
  name?: string;
  version?: number;
  providerId?: string;
  providerCode?: string;
  modelId?: string;
}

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
