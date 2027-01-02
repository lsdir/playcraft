import type { DashboardRange } from "./dashboard.js";
import type {
  PlaybookExecutionSource,
  PlaybookExecutionStatus,
} from "./playbook-execution.js";
import type { ModelRef, PlaybookStatus } from "./playbook.js";

export const PORTAL_AGENT_TARGET_TYPE = "portal";
export const PORTAL_AGENT_SCOPE = "main";

export interface PortalPlaybookSummaryCard {
  readonly kind: "playbooks";
  readonly items: readonly {
    readonly id: string;
    readonly code: string;
    readonly name: string;
    readonly status: PlaybookStatus;
    readonly description: string;
  }[];
}

export interface PortalExecutionSummaryCard {
  readonly kind: "executions";
  readonly items: readonly {
    readonly id: string;
    readonly traceId: string;
    readonly playbookId: string;
    readonly playbookCode: string;
    readonly playbookName: string;
    readonly status: PlaybookExecutionStatus;
    readonly source: PlaybookExecutionSource;
    readonly errorMessage: string;
    readonly durationMs: number | null;
    readonly createdAt: string;
  }[];
}

export interface PortalConnectorSummaryCard {
  readonly kind: "connectors";
  readonly items: readonly {
    readonly id: string;
    readonly code: string;
    readonly name: string;
    readonly status: string;
    readonly type: string;
    readonly description: string;
  }[];
}

export interface PortalModelSummaryCard {
  readonly kind: "models";
  readonly groups: readonly {
    readonly providerCode: string;
    readonly providerName: string;
    readonly models: readonly {
      readonly modelId: string;
      readonly modelName: string;
    }[];
  }[];
}

export interface PortalVariableKeysCard {
  readonly kind: "variables";
  readonly apps: readonly {
    readonly id: string;
    readonly code: string;
    readonly name: string;
    readonly description: string;
    readonly keys: readonly {
      readonly key: string;
      readonly encrypted: boolean;
      readonly description: string;
    }[];
  }[];
}

export interface PortalDashboardCard {
  readonly kind: "dashboard";
  readonly range: DashboardRange;
  readonly totalExecutions: number | null;
  readonly successRate: number | null;
  readonly failedExecutions: number | null;
  readonly activeExecutions: number | null;
  readonly publishedPlaybooks: number | null;
  readonly totalPlaybooks: number | null;
  readonly enabledConnectors: number | null;
  readonly modelCount: number | null;
}

export interface PortalPlaybookRunCard {
  readonly kind: "playbook_run";
  readonly playbookId: string;
  readonly playbookCode: string;
  readonly playbookName: string;
  readonly executionId: string;
  readonly traceId: string;
  readonly input: Record<string, unknown>;
  readonly status: PlaybookExecutionStatus;
  readonly output: Record<string, unknown> | null;
  readonly errorCode: string | null;
  readonly errorMessage: string;
  readonly durationMs: number | null;
}

export interface PortalBuildJobCard {
  readonly kind: "build_job";
  readonly targetType: "playbook" | "connector";
  readonly targetId: string;
  readonly code: string;
  readonly name: string;
  readonly jobId: string;
  readonly status: string;
}

export type PortalAgentCard =
  | PortalPlaybookSummaryCard
  | PortalExecutionSummaryCard
  | PortalConnectorSummaryCard
  | PortalModelSummaryCard
  | PortalVariableKeysCard
  | PortalDashboardCard
  | PortalPlaybookRunCard
  | PortalBuildJobCard;

export interface PortalAgentMessage {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly content: string;
  readonly cards: readonly PortalAgentCard[];
  readonly providerId?: string;
  readonly modelId?: string;
  readonly createdAt: string;
}

export interface PortalAgentSessionSummary {
  readonly id: string;
  readonly title: string;
  readonly messageCount: number;
  readonly updatedAt: string;
}

export interface PortalAgentChatRequest {
  readonly sessionId?: string;
  readonly message: string;
  readonly model?: ModelRef;
}
