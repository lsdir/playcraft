import type { PageQuery } from "./admin.js";

export const SCHEDULE_TYPES = ["cron", "interval", "once"] as const;
export type ScheduleType = (typeof SCHEDULE_TYPES)[number];

export const JOB_RUN_STATUSES = ["running", "success", "failure"] as const;
export type JobRunStatus = (typeof JOB_RUN_STATUSES)[number];

export const JOB_TRIGGER_TYPES = ["scheduled", "manual"] as const;
export type JobTriggerType = (typeof JOB_TRIGGER_TYPES)[number];

export interface CronScheduleConfig {
  pattern: string;
  timezone: string;
}

export interface IntervalScheduleConfig {
  everyMs: number;
}

export interface OnceScheduleConfig {
  runAt: string;
}

export type ScheduleConfig =
  | CronScheduleConfig
  | IntervalScheduleConfig
  | OnceScheduleConfig;

export interface ScheduledJobItem {
  id: string;
  code: string;
  name: string;
  description: string;
  scheduleType: ScheduleType;
  scheduleConfig: ScheduleConfig;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: JobRunStatus | "";
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledJobLogItem {
  id: string;
  jobId: string;
  jobCode: string;
  triggerType: JobTriggerType;
  status: JobRunStatus;
  workerId: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  summary: unknown | null;
  errorMessage: string;
}

export interface ListScheduledJobsQuery extends PageQuery {
  code?: string;
  name?: string;
  scheduleType?: ScheduleType;
  enabled?: boolean;
}

export interface ListScheduledJobLogsQuery extends PageQuery {
  jobId?: string;
  jobCode?: string;
  triggerType?: JobTriggerType;
  status?: JobRunStatus;
  from?: string;
  to?: string;
}

export interface UpdateScheduledJobRequest {
  name?: string;
  description?: string;
  scheduleType?: ScheduleType;
  scheduleConfig?: ScheduleConfig;
  enabled?: boolean;
}
