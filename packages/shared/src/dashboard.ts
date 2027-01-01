import type { PlaybookExecutionSource } from "./playbook-execution.js";
import type { PlaybookStatus } from "./playbook.js";

export const DASHBOARD_RANGES = ["24h", "7d", "30d"] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

export interface DashboardExecutionTrendPoint {
  readonly bucket: string;
  readonly succeeded: number;
  readonly failed: number;
  readonly cancelled: number;
}

export interface DashboardExecutionSourceStat {
  readonly source: PlaybookExecutionSource;
  readonly count: number;
}

export interface DashboardRecentFailure {
  readonly id: string;
  readonly traceId: string;
  readonly playbookId: string;
  readonly playbookCode: string;
  readonly playbookName: string;
  readonly source: PlaybookExecutionSource;
  readonly errorCode: string | null;
  readonly errorMessage: string;
  readonly durationMs: number | null;
  readonly createdAt: string;
}

export interface DashboardExecutionMetrics {
  readonly total: number;
  readonly previousTotal: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly cancelled: number;
  readonly active: number;
  readonly successRate: number | null;
  readonly previousSuccessRate: number | null;
  readonly avgDurationMs: number | null;
  readonly trend: readonly DashboardExecutionTrendPoint[];
  readonly sources: readonly DashboardExecutionSourceStat[];
  readonly recentFailures: readonly DashboardRecentFailure[];
}

export interface DashboardRecentPlaybook {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly status: PlaybookStatus;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface DashboardPlaybookMetrics {
  readonly total: number;
  readonly published: number;
  readonly draft: number;
  readonly disabled: number;
  readonly recentUpdated: readonly DashboardRecentPlaybook[];
}

export interface DashboardConnectorMetrics {
  readonly total: number;
  readonly enabled: number;
  readonly draft: number;
  readonly disabled: number;
}

export interface DashboardModelMetrics {
  readonly providerCount: number;
  readonly enabledProviderCount: number;
  readonly modelCount: number;
}

export interface DashboardOverview {
  readonly range: DashboardRange;
  readonly from: string;
  readonly to: string;
  readonly executions: DashboardExecutionMetrics | null;
  readonly playbooks: DashboardPlaybookMetrics | null;
  readonly connectors: DashboardConnectorMetrics | null;
  readonly models: DashboardModelMetrics | null;
}
