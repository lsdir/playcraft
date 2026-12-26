import type { ConnectorDraft } from "./connector.js";
import type { ModelRef, PlaybookIcon, PlaybookTestCase } from "./playbook.js";

export const AGENT_BUILD_TARGET_TYPES = ["playbook", "connector"] as const;
export type AgentBuildTargetType = (typeof AGENT_BUILD_TARGET_TYPES)[number];

export const AGENT_BUILD_JOB_STATUSES = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type AgentBuildJobStatus = (typeof AGENT_BUILD_JOB_STATUSES)[number];

export const AGENT_BUILD_STAGE_STATUSES = [
  "pending",
  "running",
  "passed",
  "skipped",
  "failed",
] as const;
export type AgentBuildStageStatus = (typeof AGENT_BUILD_STAGE_STATUSES)[number];

export interface AgentBuildStageEvent {
  kind: "info" | "ok" | "err";
  text: string;
}

export type AgentBuildStageOutput =
  | { type: "markdown"; content: string }
  | {
      type: "spec";
      inputSchema: Record<string, unknown>;
      outputSchema: Record<string, unknown>;
      testCases: PlaybookTestCase[];
    }
  | { type: "code"; content: string }
  | { type: "connector"; draft: ConnectorDraft };

export interface AgentBuildStage {
  key: string;
  label: string;
  status: AgentBuildStageStatus;
  liveText?: string;
  events?: AgentBuildStageEvent[];
  output?: AgentBuildStageOutput;
}

export interface ClarifyQuestionOption {
  value: string;
  label: string;
}

export interface ClarifyQuestion {
  id: string;
  question: string;
  type: "single" | "multi" | "text";
  options?: ClarifyQuestionOption[];
  placeholder?: string;
}

export interface ClarifyAnswerItem {
  questionId: string;
  question: string;
  selectedOptions?: string[];
  text?: string;
  skipped?: boolean;
}

export interface ClarifyRoundRecord {
  round: number;
  questions: ClarifyQuestion[];
  answers: ClarifyAnswerItem[];
}

export interface AgentBuildClarifyRequest {
  name: string;
  code: string;
  description?: string;
  history?: ClarifyRoundRecord[];
  round: number;
  model?: ModelRef | null;
}

export interface AgentBuildClarifyResponse {
  ready: boolean;
  questions: ClarifyQuestion[];
  reasoning?: string;
}

export interface AgentBuildStartRequest {
  name: string;
  code: string;
  description?: string;
  iconUrl?: string | null;
  icon?: PlaybookIcon | null;
  clarifications?: ClarifyRoundRecord[];
  model?: ModelRef | null;
}

export interface AgentBuildRetryRequest {
  clarifications?: ClarifyRoundRecord[];
}

export interface AgentBuildJobSummary {
  id: string;
  targetType: AgentBuildTargetType;
  targetId: string;
  status: AgentBuildJobStatus;
  errorMessage?: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string | null;
}

export interface AgentBuildJobDetail extends AgentBuildJobSummary {
  stages: AgentBuildStage[];
  clarifications: ClarifyRoundRecord[];
  createdBy: string;
}
