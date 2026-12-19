import { hostname } from "node:os";
import {
  JOB_RUN_STATUSES,
  JOB_TRIGGER_TYPES,
  type JobTriggerType,
  type ListScheduledJobLogsQuery,
  type ListScheduledJobsQuery,
  type OnceScheduleConfig,
  type PaginatedResult,
  type ScheduleConfig,
  type ScheduleType,
  type ScheduledJobItem,
  type ScheduledJobLogItem,
  type UpdateScheduledJobRequest,
} from "@pc/shared";
import {
  normalizePage,
  normalizePageSize,
  normalizeSearchTerm,
} from "../db/query.ts";
import { AppError } from "../errors.ts";
import type { JobDispatchPayload, JobScheduler } from "./engine.ts";
import type { ScheduledJobRepository } from "./repository.ts";
import { parseScheduleType, validateScheduleConfig } from "./validation.ts";

export interface JobExecutionContext {
  readonly jobId: string;
  readonly jobCode: string;
  readonly triggerType: JobTriggerType;
  readonly workerId: string;
  readonly payload?: Record<string, unknown>;
}

export type JobHandler = (
  ctx: JobExecutionContext,
) => Promise<Record<string, unknown> | undefined>;

export interface BuiltinJobDefinition {
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly scheduleType: ScheduleType;
  readonly scheduleConfig: ScheduleConfig;
  readonly enabled: boolean;
  readonly handler: JobHandler;
}

export class SchedulerService {
  readonly #repo: ScheduledJobRepository;
  readonly #scheduler: JobScheduler;
  readonly #handlers = new Map<string, JobHandler>();
  readonly #definitions: BuiltinJobDefinition[] = [];
  readonly #workerId: string;

  constructor(
    repo: ScheduledJobRepository,
    scheduler: JobScheduler,
    workerId = `${hostname()}:${process.pid}`,
  ) {
    this.#repo = repo;
    this.#scheduler = scheduler;
    this.#workerId = workerId.slice(0, 128);
  }

  register(definition: BuiltinJobDefinition): void {
    this.#definitions.push(definition);
    this.#handlers.set(definition.code, definition.handler);
  }

  async start(): Promise<void> {
    for (const def of this.#definitions) {
      await this.#repo.seedJobIfMissing({
        code: def.code,
        name: def.name,
        description: def.description,
        scheduleType: def.scheduleType,
        scheduleConfig: def.scheduleConfig,
        enabled: def.enabled,
      });
    }

    await this.#scheduler.start(
      async (dispatch) => {
        await this.executeDispatch(dispatch);
      },
      async () => {
        await this.syncAllRegisteredJobs();
      },
    );

    await this.syncAllRegisteredJobs();
  }

  async syncAllRegisteredJobs(): Promise<void> {
    const jobs = await this.#repo.listAllJobs();
    for (const job of jobs) {
      if (this.#handlers.has(job.code)) {
        await this.#scheduler.syncJob(job);
      }
    }
  }

  async close(): Promise<void> {
    await this.#scheduler.close();
  }

  async listJobs(
    query: ListScheduledJobsQuery = {},
  ): Promise<PaginatedResult<ScheduledJobItem>> {
    const page = await this.#repo.listJobs({
      page: normalizePage(query.page),
      pageSize: normalizePageSize(query.pageSize),
      code: normalizeSearchTerm(query.code),
      name: normalizeSearchTerm(query.name),
      scheduleType: query.scheduleType
        ? parseScheduleType(query.scheduleType)
        : undefined,
      enabled: query.enabled,
    });
    const nextTimes = await this.#scheduler.getNextRunTimes(page.items);
    return {
      ...page,
      items: page.items.map((item) => ({
        ...item,
        nextRunAt: nextTimes.get(item.code) ?? null,
      })),
    };
  }

  async updateJob(
    id: string,
    input: UpdateScheduledJobRequest,
  ): Promise<ScheduledJobItem> {
    const existing = await this.#repo.findJobById(id);
    if (!existing) {
      throw new AppError(404, "JOB_NOT_FOUND", "定时任务不存在");
    }

    const patch: UpdateScheduledJobRequest = {};

    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name || name.length > 128) {
        throw new AppError(
          400,
          "INVALID_JOB_NAME",
          "任务名称需为 1-128 个字符",
        );
      }
      patch.name = name;
    }

    if (input.description !== undefined) {
      patch.description = input.description.trim();
    }

    const nextType =
      input.scheduleType !== undefined
        ? parseScheduleType(input.scheduleType)
        : existing.scheduleType;

    if (
      input.scheduleType !== undefined ||
      input.scheduleConfig !== undefined
    ) {
      patch.scheduleType = nextType;
      patch.scheduleConfig = validateScheduleConfig(
        nextType,
        input.scheduleConfig ?? existing.scheduleConfig,
      );
    }

    if (input.enabled !== undefined) {
      patch.enabled = Boolean(input.enabled);
    }

    const updated = await this.#repo.updateJob(id, patch);
    if (!updated) {
      throw new AppError(404, "JOB_NOT_FOUND", "定时任务不存在");
    }

    await this.#scheduler.syncJob(updated);
    const nextTimes = await this.#scheduler.getNextRunTimes([updated]);
    return {
      ...updated,
      nextRunAt: nextTimes.get(updated.code) ?? null,
    };
  }

  async triggerJob(id: string): Promise<ScheduledJobItem> {
    const job = await this.#repo.findJobById(id);
    if (!job) {
      throw new AppError(404, "JOB_NOT_FOUND", "定时任务不存在");
    }
    if (!this.#handlers.has(job.code)) {
      throw new AppError(
        400,
        "JOB_HANDLER_MISSING",
        `未找到任务处理器: ${job.code}`,
      );
    }
    await this.#scheduler.triggerNow(job);
    const latest = (await this.#repo.findJobById(id)) ?? job;
    const nextTimes = await this.#scheduler.getNextRunTimes([latest]);
    return {
      ...latest,
      nextRunAt: nextTimes.get(latest.code) ?? null,
    };
  }

  async scheduleOnce(
    jobCode: string,
    delayMs: number,
    payload?: Record<string, unknown>,
  ): Promise<void> {
    if (!this.#handlers.has(jobCode)) {
      throw new AppError(
        400,
        "JOB_HANDLER_MISSING",
        `未找到任务处理器: ${jobCode}`,
      );
    }
    await this.#scheduler.scheduleOnce(jobCode, delayMs, payload);
  }

  async listJobLogs(
    query: ListScheduledJobLogsQuery = {},
  ): Promise<PaginatedResult<ScheduledJobLogItem>> {
    return this.#repo.listJobLogs({
      page: normalizePage(query.page),
      pageSize: normalizePageSize(query.pageSize),
      jobId: normalizeSearchTerm(query.jobId),
      jobCode: normalizeSearchTerm(query.jobCode),
      triggerType: parseOptionalEnum(
        query.triggerType,
        JOB_TRIGGER_TYPES,
        "INVALID_TRIGGER_TYPE",
        "非法的触发方式筛选值",
      ),
      status: parseOptionalEnum(
        query.status,
        JOB_RUN_STATUSES,
        "INVALID_JOB_STATUS",
        "非法的执行状态筛选值",
      ),
      from: parseOptionalDate(query.from),
      to: parseOptionalDate(query.to),
    });
  }

  async executeDispatch(dispatch: JobDispatchPayload): Promise<void> {
    const job = dispatch.jobId
      ? await this.#repo.findJobById(dispatch.jobId)
      : await this.#repo.findJobByCode(dispatch.jobCode);
    if (!job) return;

    const handler = this.#handlers.get(job.code);
    if (!handler) {
      throw new Error(`No registered handler for scheduled job: ${job.code}`);
    }

    const startedAt = new Date();
    const log = await this.#repo.createJobLog({
      jobId: job.id,
      jobCode: job.code,
      triggerType: dispatch.triggerType,
      workerId: this.#workerId,
      startedAt,
    });
    await this.#repo.markJobLastRun(job.id, "running", startedAt);

    const wasScheduledOnce =
      job.scheduleType === "once" && dispatch.triggerType === "scheduled";
    const originalRunAt = wasScheduledOnce
      ? (job.scheduleConfig as OnceScheduleConfig).runAt
      : undefined;

    let status: "success" | "failure" = "success";
    let summary: Record<string, unknown> | null = null;
    let errorMessage = "";
    let caughtError: unknown;

    try {
      const result = await handler({
        jobId: job.id,
        jobCode: job.code,
        triggerType: dispatch.triggerType,
        workerId: this.#workerId,
        payload: dispatch.payload,
      });
      summary = result ?? null;
    } catch (error) {
      status = "failure";
      errorMessage = error instanceof Error ? error.message : String(error);
      caughtError = error;
    }

    let disableAfterRun = false;
    if (wasScheduledOnce) {
      const latest = await this.#repo.findJobById(job.id);
      disableAfterRun =
        latest !== null &&
        latest.scheduleType === "once" &&
        (latest.scheduleConfig as OnceScheduleConfig).runAt === originalRunAt;
    }

    const finishedAt = new Date();
    const durationMs = Math.max(0, finishedAt.getTime() - startedAt.getTime());
    await this.#repo.finishJobLog(log.id, {
      status,
      finishedAt,
      durationMs,
      summary,
      errorMessage,
    });
    await this.#repo.markJobLastRun(
      job.id,
      status,
      finishedAt,
      disableAfterRun,
    );

    if (status === "failure") {
      throw caughtError;
    }
  }
}

function parseOptionalEnum<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  errorCode: string,
  errorMessage: string,
): T | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (!allowed.includes(trimmed as T)) {
    throw new AppError(400, errorCode, errorMessage);
  }
  return trimmed as T;
}

function parseOptionalDate(raw: string | undefined): Date | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(400, "INVALID_DATE_RANGE", "非法的时间筛选格式");
  }
  return parsed;
}
