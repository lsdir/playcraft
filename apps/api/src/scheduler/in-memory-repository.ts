import { randomUUID } from "node:crypto";
import type {
  JobRunStatus,
  PaginatedResult,
  ScheduleConfig,
  ScheduleType,
  ScheduledJobItem,
  ScheduledJobLogItem,
} from "@af/shared";
import type {
  CreateJobLogInput,
  FinishJobLogInput,
  ScheduledJobListFilter,
  ScheduledJobLogListFilter,
  ScheduledJobRepository,
  SeedScheduledJobInput,
} from "./repository.ts";

interface StoredJob extends ScheduledJobItem {
  readonly createdAtMs: number;
}

interface StoredJobLog extends ScheduledJobLogItem {
  readonly startedAtMs: number;
}

/**
 * In-memory test double for unit and route integration tests only.
 * Production code must use PgScheduledJobRepository.
 */
export class InMemoryScheduledJobRepository implements ScheduledJobRepository {
  readonly #jobs = new Map<string, StoredJob>();
  readonly #logs = new Map<string, StoredJobLog>();

  async seedJobIfMissing(
    input: SeedScheduledJobInput,
  ): Promise<ScheduledJobItem> {
    const existing = await this.findJobByCode(input.code);
    if (existing) return existing;

    const now = new Date();
    const record: StoredJob = {
      id: randomUUID(),
      code: input.code,
      name: input.name,
      description: input.description,
      scheduleType: input.scheduleType,
      scheduleConfig: structuredClone(input.scheduleConfig),
      enabled: input.enabled,
      lastRunAt: null,
      lastStatus: "",
      nextRunAt: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      createdAtMs: now.getTime(),
    };
    this.#jobs.set(record.id, record);
    return this.#stripJob(record);
  }

  async listAllJobs(): Promise<ScheduledJobItem[]> {
    return Array.from(this.#jobs.values())
      .sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id))
      .map((item) => this.#stripJob(item));
  }

  async listJobs(
    filter: ScheduledJobListFilter,
  ): Promise<PaginatedResult<ScheduledJobItem>> {
    const codeQ = filter.code?.toLowerCase();
    const nameQ = filter.name?.toLowerCase();

    const matched = Array.from(this.#jobs.values())
      .filter((item) => {
        if (codeQ && !item.code.toLowerCase().includes(codeQ)) return false;
        if (nameQ && !item.name.toLowerCase().includes(nameQ)) return false;
        if (filter.scheduleType && item.scheduleType !== filter.scheduleType) {
          return false;
        }
        if (filter.enabled !== undefined && item.enabled !== filter.enabled) {
          return false;
        }
        return true;
      })
      .sort(
        (a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id),
      );

    const offset = (filter.page - 1) * filter.pageSize;
    return {
      items: matched
        .slice(offset, offset + filter.pageSize)
        .map((item) => this.#stripJob(item)),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async findJobById(id: string): Promise<ScheduledJobItem | null> {
    const found = this.#jobs.get(id);
    return found ? this.#stripJob(found) : null;
  }

  async findJobByCode(code: string): Promise<ScheduledJobItem | null> {
    for (const item of this.#jobs.values()) {
      if (item.code === code) return this.#stripJob(item);
    }
    return null;
  }

  async updateJob(
    id: string,
    patch: {
      name?: string;
      description?: string;
      scheduleType?: ScheduleType;
      scheduleConfig?: ScheduleConfig;
      enabled?: boolean;
    },
  ): Promise<ScheduledJobItem | null> {
    const existing = this.#jobs.get(id);
    if (!existing) return null;

    const updated: StoredJob = {
      ...existing,
      name: patch.name ?? existing.name,
      description: patch.description ?? existing.description,
      scheduleType: patch.scheduleType ?? existing.scheduleType,
      scheduleConfig: patch.scheduleConfig
        ? structuredClone(patch.scheduleConfig)
        : existing.scheduleConfig,
      enabled: patch.enabled ?? existing.enabled,
      updatedAt: new Date().toISOString(),
    };
    this.#jobs.set(id, updated);
    return this.#stripJob(updated);
  }

  async markJobLastRun(
    id: string,
    status: JobRunStatus,
    ranAt: Date,
    disableJob = false,
  ): Promise<void> {
    const existing = this.#jobs.get(id);
    if (!existing) return;
    this.#jobs.set(id, {
      ...existing,
      lastRunAt: ranAt.toISOString(),
      lastStatus: status,
      enabled: disableJob ? false : existing.enabled,
      updatedAt: new Date().toISOString(),
    });
  }

  async createJobLog(input: CreateJobLogInput): Promise<ScheduledJobLogItem> {
    const record: StoredJobLog = {
      id: randomUUID(),
      jobId: input.jobId,
      jobCode: input.jobCode,
      triggerType: input.triggerType,
      status: "running",
      workerId: input.workerId,
      startedAt: input.startedAt.toISOString(),
      finishedAt: null,
      durationMs: null,
      summary: null,
      errorMessage: "",
      startedAtMs: input.startedAt.getTime(),
    };
    this.#logs.set(record.id, record);
    return this.#stripLog(record);
  }

  async finishJobLog(logId: string, input: FinishJobLogInput): Promise<void> {
    const existing = this.#logs.get(logId);
    if (!existing) return;
    this.#logs.set(logId, {
      ...existing,
      status: input.status,
      finishedAt: input.finishedAt.toISOString(),
      durationMs: input.durationMs,
      summary: input.summary,
      errorMessage: input.errorMessage,
    });
  }

  async listJobLogs(
    filter: ScheduledJobLogListFilter,
  ): Promise<PaginatedResult<ScheduledJobLogItem>> {
    const codeQ = filter.jobCode?.toLowerCase();
    const fromMs = filter.from?.getTime();
    const toMs = filter.to?.getTime();

    const matched = Array.from(this.#logs.values())
      .filter((item) => {
        if (filter.jobId && item.jobId !== filter.jobId) return false;
        if (codeQ && !item.jobCode.toLowerCase().includes(codeQ)) return false;
        if (filter.triggerType && item.triggerType !== filter.triggerType) {
          return false;
        }
        if (filter.status && item.status !== filter.status) return false;
        if (fromMs !== undefined && item.startedAtMs < fromMs) return false;
        if (toMs !== undefined && item.startedAtMs > toMs) return false;
        return true;
      })
      .sort(
        (a, b) => b.startedAtMs - a.startedAtMs || b.id.localeCompare(a.id),
      );

    const offset = (filter.page - 1) * filter.pageSize;
    return {
      items: matched
        .slice(offset, offset + filter.pageSize)
        .map((item) => this.#stripLog(item)),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  #stripJob(job: StoredJob): ScheduledJobItem {
    const { createdAtMs: _ignore, ...item } = job;
    return {
      ...item,
      scheduleConfig: structuredClone(item.scheduleConfig),
    };
  }

  #stripLog(log: StoredJobLog): ScheduledJobLogItem {
    const { startedAtMs: _ignore, ...item } = log;
    return { ...item };
  }
}
