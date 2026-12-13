import type {
  JobRunStatus,
  JobTriggerType,
  PaginatedResult,
  ScheduleConfig,
  ScheduleType,
  ScheduledJobItem,
  ScheduledJobLogItem,
} from "@af/shared";
import {
  type SQL,
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  lte,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { escapeLike } from "../db/query.ts";
import { scheduledJobLogs, scheduledJobs } from "../db/schema.ts";

export interface SeedScheduledJobInput {
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly scheduleType: ScheduleType;
  readonly scheduleConfig: ScheduleConfig;
  readonly enabled: boolean;
}

export interface ScheduledJobListFilter {
  readonly page: number;
  readonly pageSize: number;
  readonly code?: string;
  readonly name?: string;
  readonly scheduleType?: ScheduleType;
  readonly enabled?: boolean;
}

export interface ScheduledJobLogListFilter {
  readonly page: number;
  readonly pageSize: number;
  readonly jobId?: string;
  readonly jobCode?: string;
  readonly triggerType?: JobTriggerType;
  readonly status?: JobRunStatus;
  readonly from?: Date;
  readonly to?: Date;
}

export interface CreateJobLogInput {
  readonly jobId: string;
  readonly jobCode: string;
  readonly triggerType: JobTriggerType;
  readonly workerId: string;
  readonly startedAt: Date;
}

export interface FinishJobLogInput {
  readonly status: "success" | "failure";
  readonly finishedAt: Date;
  readonly durationMs: number;
  readonly summary: unknown | null;
  readonly errorMessage: string;
}

export interface ScheduledJobRepository {
  seedJobIfMissing(input: SeedScheduledJobInput): Promise<ScheduledJobItem>;
  listAllJobs(): Promise<ScheduledJobItem[]>;
  listJobs(
    filter: ScheduledJobListFilter,
  ): Promise<PaginatedResult<ScheduledJobItem>>;
  findJobById(id: string): Promise<ScheduledJobItem | null>;
  findJobByCode(code: string): Promise<ScheduledJobItem | null>;
  updateJob(
    id: string,
    patch: {
      name?: string;
      description?: string;
      scheduleType?: ScheduleType;
      scheduleConfig?: ScheduleConfig;
      enabled?: boolean;
    },
  ): Promise<ScheduledJobItem | null>;
  markJobLastRun(
    id: string,
    status: JobRunStatus,
    ranAt: Date,
    disableJob?: boolean,
  ): Promise<void>;
  createJobLog(input: CreateJobLogInput): Promise<ScheduledJobLogItem>;
  finishJobLog(logId: string, input: FinishJobLogInput): Promise<void>;
  listJobLogs(
    filter: ScheduledJobLogListFilter,
  ): Promise<PaginatedResult<ScheduledJobLogItem>>;
}

export class PgScheduledJobRepository implements ScheduledJobRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async seedJobIfMissing(
    input: SeedScheduledJobInput,
  ): Promise<ScheduledJobItem> {
    await this.#db
      .insert(scheduledJobs)
      .values({
        code: input.code,
        name: input.name,
        description: input.description,
        scheduleType: input.scheduleType,
        scheduleConfig: input.scheduleConfig,
        enabled: input.enabled,
      })
      .onConflictDoNothing({ target: scheduledJobs.code });

    const job = await this.findJobByCode(input.code);
    if (!job) {
      throw new Error(`Failed to seed scheduled job: ${input.code}`);
    }
    return job;
  }

  async listAllJobs(): Promise<ScheduledJobItem[]> {
    const rows = await this.#db
      .select()
      .from(scheduledJobs)
      .orderBy(asc(scheduledJobs.createdAt), asc(scheduledJobs.id));
    return rows.map(toJobItem);
  }

  async listJobs(
    filter: ScheduledJobListFilter,
  ): Promise<PaginatedResult<ScheduledJobItem>> {
    const conditions: SQL[] = [];
    if (filter.code) {
      conditions.push(
        ilike(scheduledJobs.code, `%${escapeLike(filter.code)}%`),
      );
    }
    if (filter.name) {
      conditions.push(
        ilike(scheduledJobs.name, `%${escapeLike(filter.name)}%`),
      );
    }
    if (filter.scheduleType) {
      conditions.push(eq(scheduledJobs.scheduleType, filter.scheduleType));
    }
    if (filter.enabled !== undefined) {
      conditions.push(eq(scheduledJobs.enabled, filter.enabled));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const offset = (filter.page - 1) * filter.pageSize;

    const [countRows, rows] = await Promise.all([
      this.#db
        .select({ total: count() })
        .from(scheduledJobs)
        .where(whereClause),
      this.#db
        .select()
        .from(scheduledJobs)
        .where(whereClause)
        .orderBy(asc(scheduledJobs.createdAt), asc(scheduledJobs.id))
        .limit(filter.pageSize)
        .offset(offset),
    ]);

    return {
      items: rows.map(toJobItem),
      total: Number(countRows[0]?.total ?? 0),
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async findJobById(id: string): Promise<ScheduledJobItem | null> {
    const rows = await this.#db
      .select()
      .from(scheduledJobs)
      .where(eq(scheduledJobs.id, id))
      .limit(1);
    return rows[0] ? toJobItem(rows[0]) : null;
  }

  async findJobByCode(code: string): Promise<ScheduledJobItem | null> {
    const rows = await this.#db
      .select()
      .from(scheduledJobs)
      .where(eq(scheduledJobs.code, code))
      .limit(1);
    return rows[0] ? toJobItem(rows[0]) : null;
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
    const updates: Partial<typeof scheduledJobs.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (patch.name !== undefined) updates.name = patch.name;
    if (patch.description !== undefined)
      updates.description = patch.description;
    if (patch.scheduleType !== undefined) {
      updates.scheduleType = patch.scheduleType;
    }
    if (patch.scheduleConfig !== undefined) {
      updates.scheduleConfig = patch.scheduleConfig;
    }
    if (patch.enabled !== undefined) updates.enabled = patch.enabled;

    const rows = await this.#db
      .update(scheduledJobs)
      .set(updates)
      .where(eq(scheduledJobs.id, id))
      .returning();
    return rows[0] ? toJobItem(rows[0]) : null;
  }

  async markJobLastRun(
    id: string,
    status: JobRunStatus,
    ranAt: Date,
    disableJob = false,
  ): Promise<void> {
    const updates: Partial<typeof scheduledJobs.$inferInsert> = {
      lastRunAt: ranAt,
      lastStatus: status,
      updatedAt: new Date(),
    };
    if (disableJob) {
      updates.enabled = false;
    }
    await this.#db
      .update(scheduledJobs)
      .set(updates)
      .where(eq(scheduledJobs.id, id));
  }

  async createJobLog(input: CreateJobLogInput): Promise<ScheduledJobLogItem> {
    const inserted = await this.#db
      .insert(scheduledJobLogs)
      .values({
        jobId: input.jobId,
        jobCode: input.jobCode,
        triggerType: input.triggerType,
        status: "running",
        workerId: input.workerId,
        startedAt: input.startedAt,
      })
      .returning();

    const created = inserted[0];
    if (!created) {
      throw new Error("Failed to insert scheduled_job_logs row");
    }
    return toJobLogItem(created);
  }

  async finishJobLog(logId: string, input: FinishJobLogInput): Promise<void> {
    await this.#db
      .update(scheduledJobLogs)
      .set({
        status: input.status,
        finishedAt: input.finishedAt,
        durationMs: input.durationMs,
        summary: input.summary,
        errorMessage: input.errorMessage,
      })
      .where(eq(scheduledJobLogs.id, logId));
  }

  async listJobLogs(
    filter: ScheduledJobLogListFilter,
  ): Promise<PaginatedResult<ScheduledJobLogItem>> {
    const conditions: SQL[] = [];
    if (filter.jobId) {
      conditions.push(eq(scheduledJobLogs.jobId, filter.jobId));
    }
    if (filter.jobCode) {
      conditions.push(
        ilike(scheduledJobLogs.jobCode, `%${escapeLike(filter.jobCode)}%`),
      );
    }
    if (filter.triggerType) {
      conditions.push(eq(scheduledJobLogs.triggerType, filter.triggerType));
    }
    if (filter.status) {
      conditions.push(eq(scheduledJobLogs.status, filter.status));
    }
    if (filter.from) {
      conditions.push(gte(scheduledJobLogs.startedAt, filter.from));
    }
    if (filter.to) {
      conditions.push(lte(scheduledJobLogs.startedAt, filter.to));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const offset = (filter.page - 1) * filter.pageSize;

    const [countRows, rows] = await Promise.all([
      this.#db
        .select({ total: count() })
        .from(scheduledJobLogs)
        .where(whereClause),
      this.#db
        .select()
        .from(scheduledJobLogs)
        .where(whereClause)
        .orderBy(desc(scheduledJobLogs.startedAt), desc(scheduledJobLogs.id))
        .limit(filter.pageSize)
        .offset(offset),
    ]);

    return {
      items: rows.map(toJobLogItem),
      total: Number(countRows[0]?.total ?? 0),
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }
}

function toJobItem(row: typeof scheduledJobs.$inferSelect): ScheduledJobItem {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    scheduleType: row.scheduleType,
    scheduleConfig: row.scheduleConfig,
    enabled: row.enabled,
    lastRunAt: row.lastRunAt ? row.lastRunAt.toISOString() : null,
    lastStatus: row.lastStatus,
    nextRunAt: null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toJobLogItem(
  row: typeof scheduledJobLogs.$inferSelect,
): ScheduledJobLogItem {
  return {
    id: row.id,
    jobId: row.jobId,
    jobCode: row.jobCode,
    triggerType: row.triggerType,
    status: row.status,
    workerId: row.workerId,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
    durationMs: row.durationMs,
    summary: row.summary ?? null,
    errorMessage: row.errorMessage,
  };
}
