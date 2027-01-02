import type {
  CreatePlaybookScheduleRequest,
  CronScheduleConfig,
  IntervalScheduleConfig,
  OnceScheduleConfig,
  PaginatedResult,
  PlaybookScheduleItem,
  ScheduleConfig,
  ScheduleType,
  UpdatePlaybookScheduleRequest,
} from "@pc/shared";
import { Queue, Worker, getNextMillis } from "bullmq";
import { Redis } from "ioredis";
import { AppError } from "../errors.ts";
import type { PlaybookService } from "../playbook/service.ts";
import {
  parseScheduleType,
  validateScheduleConfig,
} from "../scheduler/validation.ts";
import {
  type ListPlaybookSchedulesFilter,
  type PlaybookScheduleRecord,
  type PlaybookScheduleRepository,
  toPlaybookScheduleItem,
} from "./repository.ts";
import { resolveScheduleInput } from "./time-vars.ts";

const QUEUE_NAME = "pc-playbook-schedules";
const JOB_NAME = "playbook-schedule-fire";

interface ScheduleDispatchPayload {
  readonly scheduleId: string;
}

export interface PlaybookScheduleServiceOptions {
  readonly redisUrl?: string;
  readonly onError?: (error: unknown, context: string) => void;
}

function validateName(raw: unknown): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed || trimmed.length > 128) {
    throw new AppError(
      400,
      "INVALID_SCHEDULE_NAME",
      "触发器名称需为 1-128 字符",
    );
  }
  return trimmed;
}

function validateDescription(raw: unknown): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (trimmed.length > 500) {
    throw new AppError(
      400,
      "INVALID_SCHEDULE_DESCRIPTION",
      "描述不能超过 500 字符",
    );
  }
  return trimmed;
}

function validateInput(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError(
      400,
      "INVALID_SCHEDULE_INPUT",
      "触发入参必须为 JSON 对象",
    );
  }
  return raw as Record<string, unknown>;
}

function getScheduleTimezone(
  record: Pick<PlaybookScheduleRecord, "scheduleType" | "scheduleConfig">,
): string | undefined {
  return record.scheduleType === "cron"
    ? (record.scheduleConfig as CronScheduleConfig).timezone
    : undefined;
}

function computeNextRunAt(
  record: Pick<
    PlaybookScheduleRecord,
    "enabled" | "scheduleType" | "scheduleConfig"
  >,
): string | null {
  if (!record.enabled) return null;
  if (record.scheduleType === "cron") {
    const cfg = record.scheduleConfig as CronScheduleConfig;
    try {
      const next = getNextMillis(Date.now(), {
        pattern: cfg.pattern,
        tz: cfg.timezone,
      });
      return next !== undefined ? new Date(next).toISOString() : null;
    } catch {
      return null;
    }
  }
  if (record.scheduleType === "interval") {
    const cfg = record.scheduleConfig as IntervalScheduleConfig;
    return new Date(Date.now() + cfg.everyMs).toISOString();
  }
  const cfg = record.scheduleConfig as OnceScheduleConfig;
  const runAt = new Date(cfg.runAt);
  if (Number.isNaN(runAt.getTime()) || runAt.getTime() <= Date.now()) {
    return null;
  }
  return runAt.toISOString();
}

export class PlaybookScheduleService {
  readonly #repo: PlaybookScheduleRepository;
  readonly #playbookService: PlaybookService;
  readonly #redisUrl?: string;
  readonly #onError?: (error: unknown, context: string) => void;
  #queueConnection?: Redis;
  #workerConnection?: Redis;
  #queue?: Queue<ScheduleDispatchPayload>;
  #worker?: Worker<ScheduleDispatchPayload>;
  #queueConnectedOnce = false;
  #needsReconnectSync = false;

  constructor(
    repo: PlaybookScheduleRepository,
    playbookService: PlaybookService,
    options: PlaybookScheduleServiceOptions = {},
  ) {
    this.#repo = repo;
    this.#playbookService = playbookService;
    this.#redisUrl = options.redisUrl;
    this.#onError = options.onError;
  }

  async start(): Promise<void> {
    if (!this.#redisUrl || (this.#queue && this.#worker)) return;

    this.#queueConnection = new Redis(this.#redisUrl, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (times) => Math.min(times * 500, 10_000),
    });
    this.#queueConnection.on("error", (err) => {
      this.#needsReconnectSync = true;
      this.#onError?.(err, "Playbook schedule queue Redis error");
    });
    this.#queueConnection.on("ready", () => {
      if (!this.#queueConnectedOnce) {
        this.#queueConnectedOnce = true;
        if (!this.#needsReconnectSync) return;
      }
      this.#needsReconnectSync = false;
      void this.reconcileAll().catch((err) => {
        this.#onError?.(err, "Failed to reconcile playbook schedules");
      });
    });

    this.#workerConnection = new Redis(this.#redisUrl, {
      maxRetriesPerRequest: null,
      retryStrategy: (times) => Math.min(times * 500, 10_000),
    });
    this.#workerConnection.on("error", (err) => {
      this.#onError?.(err, "Playbook schedule worker Redis error");
    });

    this.#queue = new Queue<ScheduleDispatchPayload>(QUEUE_NAME, {
      connection: this.#queueConnection,
      defaultJobOptions: { removeOnComplete: 50, removeOnFail: 100 },
    });

    this.#worker = new Worker<ScheduleDispatchPayload>(
      QUEUE_NAME,
      async (job) => {
        await this.executeByScheduleId(job.data.scheduleId);
      },
      {
        connection: this.#workerConnection,
        concurrency: 4,
      },
    );
    this.#worker.on("error", (err) => {
      this.#onError?.(err, "Playbook schedule worker error");
    });

    await this.reconcileAll();
  }

  async close(): Promise<void> {
    await this.#worker?.close().catch(() => {});
    await this.#queue?.close().catch(() => {});
    await this.#workerConnection?.quit().catch(() => {
      this.#workerConnection?.disconnect();
    });
    await this.#queueConnection?.quit().catch(() => {
      this.#queueConnection?.disconnect();
    });
    this.#worker = undefined;
    this.#queue = undefined;
    this.#workerConnection = undefined;
    this.#queueConnection = undefined;
  }

  async reconcileAll(): Promise<void> {
    if (!this.#queue) return;
    const enabled = await this.#repo.listAllEnabled();
    const expectedIds = new Set(enabled.map((s) => s.id));
    const existing = await this.#queue.getJobSchedulers(0, -1);
    for (const item of existing) {
      if (!expectedIds.has(item.key)) {
        await this.#queue.removeJobScheduler(item.key).catch(() => {});
      }
    }
    for (const schedule of enabled) {
      await this.#syncSchedule(schedule);
    }
  }

  async #removeOnceJob(id: string): Promise<void> {
    if (!this.#queue) return;
    const job = await this.#queue.getJob(`once-${id}`).catch(() => undefined);
    await job?.remove().catch(() => {});
  }

  async #syncSchedule(record: PlaybookScheduleRecord): Promise<void> {
    if (!this.#queue) return;
    if (!record.enabled) {
      await this.#queue.removeJobScheduler(record.id).catch(() => {});
      await this.#removeOnceJob(record.id);
      return;
    }

    const payload: ScheduleDispatchPayload = { scheduleId: record.id };
    if (record.scheduleType === "cron") {
      await this.#removeOnceJob(record.id);
      const cfg = record.scheduleConfig as CronScheduleConfig;
      await this.#queue.upsertJobScheduler(
        record.id,
        { pattern: cfg.pattern, tz: cfg.timezone },
        { name: JOB_NAME, data: payload },
      );
      return;
    }
    if (record.scheduleType === "interval") {
      await this.#removeOnceJob(record.id);
      const cfg = record.scheduleConfig as IntervalScheduleConfig;
      await this.#queue.upsertJobScheduler(
        record.id,
        { every: cfg.everyMs },
        { name: JOB_NAME, data: payload },
      );
      return;
    }

    // One-time schedule: replace any previous delayed job cleanly
    await this.#queue.removeJobScheduler(record.id).catch(() => {});
    await this.#removeOnceJob(record.id);
    const cfg = record.scheduleConfig as OnceScheduleConfig;
    const delay = new Date(cfg.runAt).getTime() - Date.now();
    if (delay > 0) {
      await this.#queue.add(JOB_NAME, payload, {
        jobId: `once-${record.id}`,
        delay,
      });
    }
  }

  async executeByScheduleId(scheduleId: string): Promise<{
    executionId: string | null;
    status: "submitted" | "skipped" | "failed";
  }> {
    const record = await this.#repo.findByIdGlobal(scheduleId);
    const now = new Date();
    if (!record || !record.enabled) {
      return { executionId: null, status: "skipped" };
    }
    if (record.playbookStatus !== "published") {
      await this.#repo.recordRun(record.id, {
        lastRunAt: now,
        lastExecutionId: null,
        lastStatus: "skipped",
      });
      if (record.scheduleType === "once") {
        await this.#repo.update(record.tenantId, record.id, {
          enabled: false,
          updatedBy: "scheduler",
        });
      }
      return { executionId: null, status: "skipped" };
    }

    try {
      const resolvedInput = resolveScheduleInput(
        record.input,
        now,
        getScheduleTimezone(record),
      );
      const accepted =
        await this.#playbookService.submitPublishedPlaybookByCode(
          record.tenantId,
          record.playbookCode,
          {
            input: resolvedInput,
            actorUsername: "scheduler",
            source: "schedule",
            triggerType: "schedule",
            triggerId: record.id,
          },
        );
      await this.#repo.recordRun(record.id, {
        lastRunAt: now,
        lastExecutionId: accepted.executionId,
        lastStatus: "submitted",
      });
      return { executionId: accepted.executionId, status: "submitted" };
    } catch (error) {
      this.#onError?.(
        error,
        `Failed to dispatch playbook schedule ${record.id}`,
      );
      await this.#repo.recordRun(record.id, {
        lastRunAt: now,
        lastExecutionId: null,
        lastStatus: "failed",
      });
      return { executionId: null, status: "failed" };
    } finally {
      if (record.scheduleType === "once") {
        await this.#repo.update(record.tenantId, record.id, {
          enabled: false,
          updatedBy: "scheduler",
        });
      }
    }
  }

  async listSchedules(
    filter: ListPlaybookSchedulesFilter,
  ): Promise<PaginatedResult<PlaybookScheduleItem>> {
    const page = await this.#repo.listPage(filter);
    return {
      ...page,
      items: page.items.map((row) =>
        toPlaybookScheduleItem(row, computeNextRunAt(row)),
      ),
    };
  }

  async getSchedule(
    tenantId: string,
    id: string,
  ): Promise<PlaybookScheduleItem> {
    const record = await this.#repo.findById(tenantId, id);
    if (!record) {
      throw new AppError(404, "SCHEDULE_NOT_FOUND", "定时触发器不存在");
    }
    return toPlaybookScheduleItem(record, computeNextRunAt(record));
  }

  async createSchedule(
    tenantId: string,
    actor: string,
    body: CreatePlaybookScheduleRequest,
  ): Promise<PlaybookScheduleItem> {
    const playbookId =
      typeof body.playbookId === "string" ? body.playbookId.trim() : "";
    if (!playbookId) {
      throw new AppError(400, "INVALID_PLAYBOOK_ID", "请选择目标剧本");
    }
    const playbook = await this.#playbookService.getPlaybookDetail(
      tenantId,
      playbookId,
    );
    if (playbook.status !== "published") {
      throw new AppError(
        409,
        "PLAYBOOK_NOT_PUBLISHED",
        "仅支持为已上线剧本创建定时触发器",
      );
    }

    const name = validateName(body.name);
    const description = validateDescription(body.description);
    const scheduleType = parseScheduleType(body.scheduleType);
    const scheduleConfig = validateScheduleConfig(
      scheduleType,
      body.scheduleConfig,
    );
    const input = validateInput(body.input);
    const enabled = body.enabled ?? true;

    const record = await this.#repo.create({
      tenantId,
      playbookId,
      name,
      description,
      scheduleType,
      scheduleConfig,
      input,
      enabled,
      createdBy: actor,
    });
    await this.#syncSchedule(record);
    return toPlaybookScheduleItem(record, computeNextRunAt(record));
  }

  async updateSchedule(
    tenantId: string,
    id: string,
    actor: string,
    body: UpdatePlaybookScheduleRequest,
  ): Promise<PlaybookScheduleItem> {
    const existing = await this.#repo.findById(tenantId, id);
    if (!existing) {
      throw new AppError(404, "SCHEDULE_NOT_FOUND", "定时触发器不存在");
    }

    let nextPlaybookId: string | undefined;
    if (body.playbookId !== undefined) {
      const pbId = body.playbookId.trim();
      const playbook = await this.#playbookService.getPlaybookDetail(
        tenantId,
        pbId,
      );
      if (playbook.status !== "published") {
        throw new AppError(
          409,
          "PLAYBOOK_NOT_PUBLISHED",
          "仅支持绑定已上线剧本",
        );
      }
      nextPlaybookId = pbId;
    }

    const nextType: ScheduleType =
      body.scheduleType !== undefined
        ? parseScheduleType(body.scheduleType)
        : existing.scheduleType;
    const nextConfig: ScheduleConfig =
      body.scheduleConfig !== undefined || body.scheduleType !== undefined
        ? validateScheduleConfig(
            nextType,
            body.scheduleConfig ?? existing.scheduleConfig,
          )
        : existing.scheduleConfig;

    const updated = await this.#repo.update(tenantId, id, {
      playbookId: nextPlaybookId,
      name: body.name !== undefined ? validateName(body.name) : undefined,
      description:
        body.description !== undefined
          ? validateDescription(body.description)
          : undefined,
      scheduleType: nextType,
      scheduleConfig: nextConfig,
      input: body.input !== undefined ? validateInput(body.input) : undefined,
      enabled: body.enabled,
      updatedBy: actor,
    });
    if (!updated) {
      throw new AppError(404, "SCHEDULE_NOT_FOUND", "定时触发器不存在");
    }
    await this.#syncSchedule(updated);
    return toPlaybookScheduleItem(updated, computeNextRunAt(updated));
  }

  async deleteSchedule(tenantId: string, id: string): Promise<void> {
    const removed = await this.#repo.delete(tenantId, id);
    if (!removed) {
      throw new AppError(404, "SCHEDULE_NOT_FOUND", "定时触发器不存在");
    }
    await this.#queue?.removeJobScheduler(id).catch(() => {});
    await this.#removeOnceJob(id);
  }

  async triggerNow(
    tenantId: string,
    id: string,
    actor: string,
  ): Promise<{ executionId: string; traceId: string }> {
    const record = await this.#repo.findById(tenantId, id);
    if (!record) {
      throw new AppError(404, "SCHEDULE_NOT_FOUND", "定时触发器不存在");
    }
    if (record.playbookStatus !== "published") {
      throw new AppError(
        409,
        "PLAYBOOK_NOT_PUBLISHED",
        "目标剧本未上线，无法触发",
      );
    }
    const now = new Date();
    const resolvedInput = resolveScheduleInput(
      record.input,
      now,
      getScheduleTimezone(record),
    );
    const accepted = await this.#playbookService.submitPublishedPlaybookByCode(
      tenantId,
      record.playbookCode,
      {
        input: resolvedInput,
        actorUsername: actor,
        source: "schedule",
        triggerType: "schedule",
        triggerId: record.id,
      },
    );
    await this.#repo.recordRun(record.id, {
      lastRunAt: now,
      lastExecutionId: accepted.executionId,
      lastStatus: "submitted",
    });
    return {
      executionId: accepted.executionId,
      traceId: accepted.traceId,
    };
  }
}
