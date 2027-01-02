import type { PageQuery } from "./admin.js";
import type { ScheduleConfig, ScheduleType } from "./scheduler.js";

export const PLAYBOOK_SCHEDULE_LAST_STATUSES = [
  "submitted",
  "skipped",
  "failed",
] as const;
export type PlaybookScheduleLastStatus =
  (typeof PLAYBOOK_SCHEDULE_LAST_STATUSES)[number];

export interface PlaybookScheduleItem {
  id: string;
  playbookId: string;
  playbookCode: string;
  playbookName: string;
  playbookStatus: string;
  name: string;
  description: string;
  scheduleType: ScheduleType;
  scheduleConfig: ScheduleConfig;
  input: Record<string, unknown>;
  enabled: boolean;
  lastRunAt: string | null;
  lastExecutionId: string | null;
  lastStatus: PlaybookScheduleLastStatus | "";
  nextRunAt: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ListPlaybookSchedulesQuery extends PageQuery {
  keyword?: string;
  playbookId?: string;
  scheduleType?: ScheduleType;
  enabled?: boolean;
}

export interface CreatePlaybookScheduleRequest {
  playbookId: string;
  name: string;
  description?: string;
  scheduleType: ScheduleType;
  scheduleConfig: ScheduleConfig;
  input?: Record<string, unknown>;
  enabled?: boolean;
}

export interface UpdatePlaybookScheduleRequest {
  playbookId?: string;
  name?: string;
  description?: string;
  scheduleType?: ScheduleType;
  scheduleConfig?: ScheduleConfig;
  input?: Record<string, unknown>;
  enabled?: boolean;
}
