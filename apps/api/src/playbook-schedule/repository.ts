import { randomUUID } from "node:crypto";
import type {
  PaginatedResult,
  PlaybookScheduleItem,
  PlaybookScheduleLastStatus,
  ScheduleConfig,
  ScheduleType,
} from "@pc/shared";
import { type SQL, and, count, desc, eq, ilike, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { escapeLike } from "../db/query.ts";
import { playbookSchedules, playbooks } from "../db/schema.ts";

export interface PlaybookScheduleRecord {
  id: string;
  tenantId: string;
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
  lastRunAt: Date | null;
  lastExecutionId: string | null;
  lastStatus: PlaybookScheduleLastStatus | "";
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatePlaybookScheduleRecordInput {
  readonly tenantId: string;
  readonly playbookId: string;
  readonly name: string;
  readonly description: string;
  readonly scheduleType: ScheduleType;
  readonly scheduleConfig: ScheduleConfig;
  readonly input: Record<string, unknown>;
  readonly enabled: boolean;
  readonly createdBy: string;
}

export interface UpdatePlaybookScheduleRecordInput {
  readonly playbookId?: string;
  readonly name?: string;
  readonly description?: string;
  readonly scheduleType?: ScheduleType;
  readonly scheduleConfig?: ScheduleConfig;
  readonly input?: Record<string, unknown>;
  readonly enabled?: boolean;
  readonly updatedBy: string;
}

export interface ListPlaybookSchedulesFilter {
  readonly tenantId: string;
  readonly page: number;
  readonly pageSize: number;
  readonly keyword?: string;
  readonly playbookId?: string;
  readonly scheduleType?: ScheduleType;
  readonly enabled?: boolean;
}

export interface PlaybookScheduleRepository {
  listPage(
    filter: ListPlaybookSchedulesFilter,
  ): Promise<PaginatedResult<PlaybookScheduleRecord>>;
  listAllEnabled(): Promise<PlaybookScheduleRecord[]>;
  findById(
    tenantId: string,
    id: string,
  ): Promise<PlaybookScheduleRecord | null>;
  findByIdGlobal(id: string): Promise<PlaybookScheduleRecord | null>;
  create(
    input: CreatePlaybookScheduleRecordInput,
  ): Promise<PlaybookScheduleRecord>;
  update(
    tenantId: string,
    id: string,
    input: UpdatePlaybookScheduleRecordInput,
  ): Promise<PlaybookScheduleRecord | null>;
  recordRun(
    id: string,
    result: {
      lastRunAt: Date;
      lastExecutionId: string | null;
      lastStatus: PlaybookScheduleLastStatus;
    },
  ): Promise<void>;
  delete(tenantId: string, id: string): Promise<boolean>;
}

export function toPlaybookScheduleItem(
  record: PlaybookScheduleRecord,
  nextRunAt: string | null = null,
): PlaybookScheduleItem {
  return {
    id: record.id,
    playbookId: record.playbookId,
    playbookCode: record.playbookCode,
    playbookName: record.playbookName,
    playbookStatus: record.playbookStatus,
    name: record.name,
    description: record.description,
    scheduleType: record.scheduleType,
    scheduleConfig: record.scheduleConfig,
    input: record.input,
    enabled: record.enabled,
    lastRunAt: record.lastRunAt ? record.lastRunAt.toISOString() : null,
    lastExecutionId: record.lastExecutionId,
    lastStatus: record.lastStatus,
    nextRunAt,
    createdBy: record.createdBy,
    updatedBy: record.updatedBy,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

const SELECT_FIELDS = {
  id: playbookSchedules.id,
  tenantId: playbookSchedules.tenantId,
  playbookId: playbookSchedules.playbookId,
  playbookCode: playbooks.code,
  playbookName: playbooks.name,
  playbookStatus: playbooks.status,
  name: playbookSchedules.name,
  description: playbookSchedules.description,
  scheduleType: playbookSchedules.scheduleType,
  scheduleConfig: playbookSchedules.scheduleConfig,
  input: playbookSchedules.input,
  enabled: playbookSchedules.enabled,
  lastRunAt: playbookSchedules.lastRunAt,
  lastExecutionId: playbookSchedules.lastExecutionId,
  lastStatus: playbookSchedules.lastStatus,
  createdBy: playbookSchedules.createdBy,
  updatedBy: playbookSchedules.updatedBy,
  createdAt: playbookSchedules.createdAt,
  updatedAt: playbookSchedules.updatedAt,
};

export class DrizzlePlaybookScheduleRepository
  implements PlaybookScheduleRepository
{
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async listPage(
    filter: ListPlaybookSchedulesFilter,
  ): Promise<PaginatedResult<PlaybookScheduleRecord>> {
    const conditions: SQL[] = [eq(playbookSchedules.tenantId, filter.tenantId)];
    if (filter.playbookId) {
      conditions.push(eq(playbookSchedules.playbookId, filter.playbookId));
    }
    if (filter.scheduleType) {
      conditions.push(eq(playbookSchedules.scheduleType, filter.scheduleType));
    }
    if (filter.enabled !== undefined) {
      conditions.push(eq(playbookSchedules.enabled, filter.enabled));
    }
    if (filter.keyword) {
      const pattern = `%${escapeLike(filter.keyword)}%`;
      const kwCond = or(
        ilike(playbookSchedules.name, pattern),
        ilike(playbooks.name, pattern),
        ilike(playbooks.code, pattern),
      );
      if (kwCond) conditions.push(kwCond);
    }

    const whereClause = and(...conditions);
    const offset = (filter.page - 1) * filter.pageSize;

    const [items, totalRows] = await Promise.all([
      this.#db
        .select(SELECT_FIELDS)
        .from(playbookSchedules)
        .innerJoin(playbooks, eq(playbookSchedules.playbookId, playbooks.id))
        .where(whereClause)
        .orderBy(desc(playbookSchedules.updatedAt))
        .limit(filter.pageSize)
        .offset(offset),
      this.#db
        .select({ value: count() })
        .from(playbookSchedules)
        .innerJoin(playbooks, eq(playbookSchedules.playbookId, playbooks.id))
        .where(whereClause),
    ]);

    return {
      items,
      total: Number(totalRows[0]?.value ?? 0),
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async listAllEnabled(): Promise<PlaybookScheduleRecord[]> {
    return this.#db
      .select(SELECT_FIELDS)
      .from(playbookSchedules)
      .innerJoin(playbooks, eq(playbookSchedules.playbookId, playbooks.id))
      .where(eq(playbookSchedules.enabled, true));
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<PlaybookScheduleRecord | null> {
    const [row] = await this.#db
      .select(SELECT_FIELDS)
      .from(playbookSchedules)
      .innerJoin(playbooks, eq(playbookSchedules.playbookId, playbooks.id))
      .where(
        and(
          eq(playbookSchedules.tenantId, tenantId),
          eq(playbookSchedules.id, id),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findByIdGlobal(id: string): Promise<PlaybookScheduleRecord | null> {
    const [row] = await this.#db
      .select(SELECT_FIELDS)
      .from(playbookSchedules)
      .innerJoin(playbooks, eq(playbookSchedules.playbookId, playbooks.id))
      .where(eq(playbookSchedules.id, id))
      .limit(1);
    return row ?? null;
  }

  async create(
    input: CreatePlaybookScheduleRecordInput,
  ): Promise<PlaybookScheduleRecord> {
    const [inserted] = await this.#db
      .insert(playbookSchedules)
      .values({
        tenantId: input.tenantId,
        playbookId: input.playbookId,
        name: input.name,
        description: input.description,
        scheduleType: input.scheduleType,
        scheduleConfig: input.scheduleConfig,
        input: input.input,
        enabled: input.enabled,
        createdBy: input.createdBy,
        updatedBy: input.createdBy,
      })
      .returning({ id: playbookSchedules.id });
    if (!inserted) {
      throw new Error("Failed to insert playbook schedule");
    }
    const created = await this.findById(input.tenantId, inserted.id);
    if (!created) {
      throw new Error("Failed to reload created playbook schedule");
    }
    return created;
  }

  async update(
    tenantId: string,
    id: string,
    input: UpdatePlaybookScheduleRecordInput,
  ): Promise<PlaybookScheduleRecord | null> {
    const patch: Partial<typeof playbookSchedules.$inferInsert> = {
      updatedBy: input.updatedBy,
      updatedAt: new Date(),
    };
    if (input.playbookId !== undefined) patch.playbookId = input.playbookId;
    if (input.name !== undefined) patch.name = input.name;
    if (input.description !== undefined) patch.description = input.description;
    if (input.scheduleType !== undefined)
      patch.scheduleType = input.scheduleType;
    if (input.scheduleConfig !== undefined)
      patch.scheduleConfig = input.scheduleConfig;
    if (input.input !== undefined) patch.input = input.input;
    if (input.enabled !== undefined) patch.enabled = input.enabled;

    const [updated] = await this.#db
      .update(playbookSchedules)
      .set(patch)
      .where(
        and(
          eq(playbookSchedules.tenantId, tenantId),
          eq(playbookSchedules.id, id),
        ),
      )
      .returning({ id: playbookSchedules.id });
    if (!updated) return null;
    return this.findById(tenantId, updated.id);
  }

  async recordRun(
    id: string,
    result: {
      lastRunAt: Date;
      lastExecutionId: string | null;
      lastStatus: PlaybookScheduleLastStatus;
    },
  ): Promise<void> {
    await this.#db
      .update(playbookSchedules)
      .set({
        lastRunAt: result.lastRunAt,
        lastExecutionId: result.lastExecutionId,
        lastStatus: result.lastStatus,
        updatedAt: new Date(),
      })
      .where(eq(playbookSchedules.id, id));
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const rows = await this.#db
      .delete(playbookSchedules)
      .where(
        and(
          eq(playbookSchedules.tenantId, tenantId),
          eq(playbookSchedules.id, id),
        ),
      )
      .returning({ id: playbookSchedules.id });
    return rows.length > 0;
  }
}

export class InMemoryPlaybookScheduleRepository
  implements PlaybookScheduleRepository
{
  readonly #records = new Map<string, PlaybookScheduleRecord>();
  readonly #playbookLookup: (
    tenantId: string,
    playbookId: string,
  ) => { code: string; name: string; status: string } | undefined;

  constructor(
    playbookLookup: (
      tenantId: string,
      playbookId: string,
    ) => { code: string; name: string; status: string } | undefined = () => ({
      code: "demo",
      name: "Demo",
      status: "published",
    }),
  ) {
    this.#playbookLookup = playbookLookup;
  }

  async listPage(
    filter: ListPlaybookSchedulesFilter,
  ): Promise<PaginatedResult<PlaybookScheduleRecord>> {
    const all = [...this.#records.values()]
      .filter((row) => row.tenantId === filter.tenantId)
      .filter(
        (row) => !filter.playbookId || row.playbookId === filter.playbookId,
      )
      .filter(
        (row) =>
          !filter.scheduleType || row.scheduleType === filter.scheduleType,
      )
      .filter(
        (row) => filter.enabled === undefined || row.enabled === filter.enabled,
      )
      .filter((row) => {
        if (!filter.keyword) return true;
        const kw = filter.keyword.toLowerCase();
        return (
          row.name.toLowerCase().includes(kw) ||
          row.playbookName.toLowerCase().includes(kw) ||
          row.playbookCode.toLowerCase().includes(kw)
        );
      })
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

    const start = (filter.page - 1) * filter.pageSize;
    return {
      items: all.slice(start, start + filter.pageSize),
      total: all.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async listAllEnabled(): Promise<PlaybookScheduleRecord[]> {
    return [...this.#records.values()].filter((row) => row.enabled);
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<PlaybookScheduleRecord | null> {
    const row = this.#records.get(id);
    return row && row.tenantId === tenantId ? row : null;
  }

  async findByIdGlobal(id: string): Promise<PlaybookScheduleRecord | null> {
    return this.#records.get(id) ?? null;
  }

  async create(
    input: CreatePlaybookScheduleRecordInput,
  ): Promise<PlaybookScheduleRecord> {
    const pb = this.#playbookLookup(input.tenantId, input.playbookId) ?? {
      code: "unknown",
      name: "Unknown",
      status: "published",
    };
    const now = new Date();
    const record: PlaybookScheduleRecord = {
      id: randomUUID(),
      tenantId: input.tenantId,
      playbookId: input.playbookId,
      playbookCode: pb.code,
      playbookName: pb.name,
      playbookStatus: pb.status,
      name: input.name,
      description: input.description,
      scheduleType: input.scheduleType,
      scheduleConfig: input.scheduleConfig,
      input: input.input,
      enabled: input.enabled,
      lastRunAt: null,
      lastExecutionId: null,
      lastStatus: "",
      createdBy: input.createdBy,
      updatedBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.#records.set(record.id, record);
    return record;
  }

  async update(
    tenantId: string,
    id: string,
    input: UpdatePlaybookScheduleRecordInput,
  ): Promise<PlaybookScheduleRecord | null> {
    const existing = await this.findById(tenantId, id);
    if (!existing) return null;
    const playbookId = input.playbookId ?? existing.playbookId;
    const pb =
      input.playbookId !== undefined
        ? (this.#playbookLookup(tenantId, playbookId) ?? {
            code: existing.playbookCode,
            name: existing.playbookName,
            status: existing.playbookStatus,
          })
        : {
            code: existing.playbookCode,
            name: existing.playbookName,
            status: existing.playbookStatus,
          };
    const updated: PlaybookScheduleRecord = {
      ...existing,
      playbookId,
      playbookCode: pb.code,
      playbookName: pb.name,
      playbookStatus: pb.status,
      name: input.name ?? existing.name,
      description: input.description ?? existing.description,
      scheduleType: input.scheduleType ?? existing.scheduleType,
      scheduleConfig: input.scheduleConfig ?? existing.scheduleConfig,
      input: input.input ?? existing.input,
      enabled: input.enabled ?? existing.enabled,
      updatedBy: input.updatedBy,
      updatedAt: new Date(),
    };
    this.#records.set(id, updated);
    return updated;
  }

  async recordRun(
    id: string,
    result: {
      lastRunAt: Date;
      lastExecutionId: string | null;
      lastStatus: PlaybookScheduleLastStatus;
    },
  ): Promise<void> {
    const existing = this.#records.get(id);
    if (!existing) return;
    this.#records.set(id, {
      ...existing,
      lastRunAt: result.lastRunAt,
      lastExecutionId: result.lastExecutionId,
      lastStatus: result.lastStatus,
      updatedAt: new Date(),
    });
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const existing = await this.findById(tenantId, id);
    if (!existing) return false;
    this.#records.delete(id);
    return true;
  }
}
