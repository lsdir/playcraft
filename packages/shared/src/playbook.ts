import type { PageQuery } from "./admin.js";
import type { AgentBuildJobSummary } from "./agent-build.js";
import type {
  AgentMessageItem,
  AgentMessageMetadata,
  AgentMessageRole,
} from "./agent-message.js";
import type { ConnectorType } from "./connector.js";
import type { PlaybookExecutionLog } from "./playbook-runtime.js";

export const PLAYBOOK_STATUSES = ["draft", "published", "disabled"] as const;
export type PlaybookStatus = (typeof PLAYBOOK_STATUSES)[number];

export const PLAYBOOK_VERSION_STATUSES = ["draft", "published"] as const;
export type PlaybookVersionStatus = (typeof PLAYBOOK_VERSION_STATUSES)[number];

export const PLAYBOOK_GATE_STAGES = [
  "requirements",
  "design",
  "develop",
  "test",
] as const;
export type PlaybookGateStage = (typeof PLAYBOOK_GATE_STAGES)[number];

export const PLAYBOOK_VIEW_STAGES = PLAYBOOK_GATE_STAGES;
export type PlaybookViewStage = PlaybookGateStage;

export const PLAYBOOK_EDITOR_STAGES = [
  "requirements",
  "design",
  "develop",
  "test",
  "release",
] as const;
export type PlaybookEditorStage = (typeof PLAYBOOK_EDITOR_STAGES)[number];

export const PLAYBOOK_STAGE_STATUSES = ["pending", "passed", "failed"] as const;
export type PlaybookStageStatus = (typeof PLAYBOOK_STAGE_STATUSES)[number];

export interface PlaybookStageGate {
  status: PlaybookStageStatus;
  hash: string;
  confirmedBy: string;
  confirmedAt: string | null;
}

export type PlaybookStagesMap = Record<PlaybookGateStage, PlaybookStageGate>;

export function createEmptyStageGate(
  status: PlaybookStageStatus = "pending",
): PlaybookStageGate {
  return {
    status,
    hash: "",
    confirmedBy: "",
    confirmedAt: null,
  };
}

export function createPendingStages(): PlaybookStagesMap {
  return {
    requirements: createEmptyStageGate("pending"),
    design: createEmptyStageGate("pending"),
    develop: createEmptyStageGate("pending"),
    test: createEmptyStageGate("pending"),
  };
}

export function resolveCurrentPlaybookStage(
  stages: PlaybookStagesMap,
): PlaybookEditorStage {
  for (const stage of PLAYBOOK_GATE_STAGES) {
    if (stages[stage]?.status !== "passed") {
      return stage;
    }
  }
  return "release";
}

export function areAllPlaybookStagesPassed(stages: PlaybookStagesMap): boolean {
  return PLAYBOOK_GATE_STAGES.every(
    (stage) => stages[stage]?.status === "passed",
  );
}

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

export interface PlaybookDependencies {
  connectors: PlaybookConnectorBinding[];
  playbooks: PlaybookDependencyBinding[];
  models: PlaybookModelBinding[];
}

export interface PlaybookDiagramDetail {
  nodeId: string;
  title: string;
  summary?: string;
  mermaid: string;
}

export interface PlaybookDiagram {
  overview: string;
  summary?: string;
  details: PlaybookDiagramDetail[];
}

export interface PlaybookDesign {
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  dependencies: PlaybookDependencies;
  diagram?: PlaybookDiagram | null;
}

export interface PlaybookDevelop {
  code: string;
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

export interface PlaybookTestCaseResult {
  id: string;
  name: string;
  passed: boolean;
  durationMs: number;
  actualOutput?: Record<string, unknown> | null;
  expectedOutput?: Record<string, unknown>;
  errorMessage?: string;
  runtimeError?: boolean;
  logs?: PlaybookExecutionLog[];
}

export interface PlaybookTestReport {
  ok: boolean;
  staticCheck: StaticCheckResult;
  testResults: PlaybookTestCaseResult[];
  logs: PlaybookExecutionLog[];
  ranAt?: string;
  ranBy?: string;
}

export interface PlaybookTest {
  cases: PlaybookTestCase[];
  report: PlaybookTestReport | null;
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
  status: PlaybookVersionStatus;
  version: number | null;
  requirements: string;
  design: PlaybookDesign;
  develop: PlaybookDevelop;
  test: PlaybookTest;
  stages: PlaybookStagesMap;
  changelog: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface PlaybookItem {
  id: string;
  code: string;
  name: string;
  description: string;
  icon?: PlaybookIcon | null;
  status: PlaybookStatus;
  activeVersionId: string | null;
  activeVersion: number | null;
  hasDraft: boolean;
  currentStage: PlaybookEditorStage;
  createdBy: string;
  updatedBy: string;
  updatedAt: string;
  createdAt: string;
  latestBuildJob?: AgentBuildJobSummary | null;
}

export interface PlaybookDetail extends PlaybookItem {
  requirements: string;
  design: PlaybookDesign;
  develop: PlaybookDevelop;
  test: PlaybookTest;
  stages: PlaybookStagesMap;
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
  icon?: PlaybookIcon | null;
}

export interface UpdatePlaybookDraftRequest {
  name?: string;
  description?: string;
  icon?: PlaybookIcon | null;
  requirements?: string;
  design?: Partial<Omit<PlaybookDesign, "dependencies">> & {
    dependencies?: Partial<PlaybookDependencies>;
  };
  develop?: Partial<PlaybookDevelop>;
  testCases?: PlaybookTestCase[];
}

export interface ConfirmPlaybookStageRequest {
  requirements?: string;
  design?: Partial<PlaybookDesign>;
  develop?: Partial<PlaybookDevelop>;
}

export interface PublishPlaybookRequest {
  changelog?: string;
}

export interface RunPlaybookTestRequest {
  code?: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  testCases?: PlaybookTestCase[];
  caseId?: string;
}

export type PlaybookAiScope = PlaybookGateStage;
export type PlaybookAiRole = AgentMessageRole;
export type PlaybookAiMessageMetadata = AgentMessageMetadata;
export type PlaybookAiMessageItem = AgentMessageItem;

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
