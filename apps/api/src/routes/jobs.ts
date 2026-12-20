import type {
  JobRunStatus,
  JobTriggerType,
  PaginatedResult,
  ScheduleType,
  ScheduledJobItem,
  ScheduledJobLogItem,
  UpdateScheduledJobRequest,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import type { AuthGuards } from "../auth/guards.ts";
import { AppError } from "../errors.ts";
import type { SchedulerService } from "../scheduler/service.ts";

export interface JobRoutesOptions {
  readonly schedulerService: SchedulerService;
  readonly guards: AuthGuards;
}

interface ListJobsQuerystring {
  code?: string;
  name?: string;
  scheduleType?: string;
  enabled?: string;
  page?: string;
  pageSize?: string;
}

interface ListJobLogsQuerystring {
  jobId?: string;
  jobCode?: string;
  triggerType?: string;
  status?: string;
  from?: string;
  to?: string;
  page?: string;
  pageSize?: string;
}

export function registerJobRoutes(
  app: FastifyInstance,
  options: JobRoutesOptions,
): void {
  const { schedulerService, guards } = options;

  app.get<{ Querystring: ListJobsQuerystring }>(
    "/api/admin/jobs",
    { preHandler: guards.requirePermission("job:read") },
    async (request): Promise<PaginatedResult<ScheduledJobItem>> => {
      const { code, name, scheduleType, enabled, page, pageSize } =
        request.query;
      return schedulerService.listJobs({
        code,
        name,
        scheduleType: scheduleType as ScheduleType | undefined,
        enabled: parseOptionalBoolean(enabled),
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      });
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateScheduledJobRequest }>(
    "/api/admin/jobs/:id",
    {
      preHandler: guards.requirePermission("job:write"),
      config: {
        audit: {
          action: "job.update",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ job: ScheduledJobItem }> => {
      const job = await schedulerService.updateJob(
        request.params.id,
        request.body ?? ({} as UpdateScheduledJobRequest),
      );
      return { job };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/admin/jobs/:id/trigger",
    {
      preHandler: guards.requirePermission("job:write"),
      config: {
        audit: {
          action: "job.trigger",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ job: ScheduledJobItem }> => {
      const job = await schedulerService.triggerJob(request.params.id);
      return { job };
    },
  );

  app.get<{ Params: { id: string }; Querystring: ListJobLogsQuerystring }>(
    "/api/admin/jobs/:id/logs",
    { preHandler: guards.requirePermission("job:read") },
    async (request): Promise<PaginatedResult<ScheduledJobLogItem>> => {
      return schedulerService.listJobLogs({
        jobId: request.params.id,
        ...parseJobLogFilters(request.query),
      });
    },
  );

  app.get<{ Querystring: ListJobLogsQuerystring }>(
    "/api/admin/job-logs",
    { preHandler: guards.requirePermission("job:read") },
    async (request): Promise<PaginatedResult<ScheduledJobLogItem>> => {
      return schedulerService.listJobLogs({
        jobId: request.query.jobId,
        jobCode: request.query.jobCode,
        ...parseJobLogFilters(request.query),
      });
    },
  );
}

function parseJobLogFilters(query: ListJobLogsQuerystring) {
  return {
    triggerType: query.triggerType as JobTriggerType | undefined,
    status: query.status as JobRunStatus | undefined,
    from: query.from,
    to: query.to,
    page: query.page ? Number(query.page) : undefined,
    pageSize: query.pageSize ? Number(query.pageSize) : undefined,
  };
}

function parseOptionalBoolean(raw: string | undefined): boolean | undefined {
  const trimmed = raw?.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  throw new AppError(400, "INVALID_ENABLED_FILTER", "非法的启用状态筛选值");
}
