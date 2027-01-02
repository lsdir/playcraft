import type {
  PaginatedResult,
  PlaybookExecutionDetail,
  PlaybookExecutionItem,
  PlaybookExecutionLog,
  PlaybookExecutionSource,
  PlaybookExecutionStatus,
  PlaybookExecutionTerminalStatus,
  PlaybookExecutorInfo,
  PlaybookTriggerType,
} from "@pc/shared";
import {
  type SQL,
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { escapeLike } from "../db/query.ts";
import {
  playbookInvocations,
  playbookVersions,
  playbooks,
} from "../db/schema.ts";

const NON_TERMINAL_STATUSES: readonly PlaybookExecutionStatus[] = [
  "created",
  "pending",
  "running",
  "cancelling",
];

export interface CreatePlaybookExecutionInput {
  readonly id: string;
  readonly traceId: string;
  readonly parentExecutionId?: string | null;
  readonly tenantId: string;
  readonly playbookId: string;
  readonly versionId: string | null;
  readonly source: PlaybookExecutionSource;
  readonly status?: Extract<
    PlaybookExecutionStatus,
    "created" | "pending" | "running"
  >;
  readonly input: Record<string, unknown> | null;
  readonly credentialId?: string | null;
  readonly triggerType?: PlaybookTriggerType | null;
  readonly triggerId?: string | null;
  readonly createdBy: string;
}

export interface MarkPlaybookExecutionRunningInput {
  readonly id: string;
  readonly tenantId: string;
  readonly executor: PlaybookExecutorInfo | null;
  readonly startedAt: Date;
}

export interface FinishPlaybookExecutionInput {
  readonly id: string;
  readonly tenantId: string;
  readonly status: PlaybookExecutionTerminalStatus;
  readonly errorCode: string | null;
  readonly errorMessage: string;
  readonly output: Record<string, unknown> | null;
  readonly logs: PlaybookExecutionLog[];
  readonly executor: PlaybookExecutorInfo | null;
  readonly durationMs: number | null;
  readonly startedAt?: Date | null;
  readonly finishedAt: Date;
}

export interface PlaybookExecutionListFilter {
  readonly tenantId: string;
  readonly page: number;
  readonly pageSize: number;
  readonly playbookId?: string;
  readonly versionId?: string;
  readonly traceId?: string;
  readonly status?: PlaybookExecutionStatus;
  readonly source?: PlaybookExecutionSource;
  readonly createdBy?: string;
  readonly credentialId?: string;
  readonly triggerType?: PlaybookTriggerType;
  readonly triggerId?: string;
  readonly keyword?: string;
  readonly from?: Date;
  readonly to?: Date;
}

export interface PlaybookExecutionStatusRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly playbookId: string;
  readonly status: PlaybookExecutionStatus;
}

export interface PlaybookExecutionRepository {
  create(input: CreatePlaybookExecutionInput): Promise<void>;
  markPending(tenantId: string, id: string): Promise<boolean>;
  markRunning(input: MarkPlaybookExecutionRunningInput): Promise<boolean>;
  markCancelling(tenantId: string, id: string): Promise<boolean>;
  finish(input: FinishPlaybookExecutionInput): Promise<boolean>;
  findById(
    tenantId: string,
    id: string,
  ): Promise<PlaybookExecutionDetail | null>;
  findStatusByIdGlobal(
    id: string,
  ): Promise<PlaybookExecutionStatusRecord | null>;
  listPage(
    filter: PlaybookExecutionListFilter,
  ): Promise<PaginatedResult<PlaybookExecutionItem>>;
  deleteOlderThan(cutoff: Date): Promise<number>;
}

const ITEM_SELECT_COLUMNS = {
  id: playbookInvocations.id,
  traceId: playbookInvocations.traceId,
  parentExecutionId: playbookInvocations.parentExecutionId,
  playbookId: playbookInvocations.playbookId,
  playbookCode: playbooks.code,
  playbookName: playbooks.name,
  versionId: playbookInvocations.versionId,
  versionNumber: playbookVersions.version,
  source: playbookInvocations.source,
  status: playbookInvocations.status,
  errorCode: playbookInvocations.errorCode,
  errorMessage: playbookInvocations.errorMessage,
  executor: playbookInvocations.executor,
  durationMs: playbookInvocations.durationMs,
  credentialId: playbookInvocations.credentialId,
  triggerType: playbookInvocations.triggerType,
  triggerId: playbookInvocations.triggerId,
  createdBy: playbookInvocations.createdBy,
  createdAt: playbookInvocations.createdAt,
  startedAt: playbookInvocations.startedAt,
  finishedAt: playbookInvocations.finishedAt,
};

function toItem(row: {
  id: string;
  traceId: string;
  parentExecutionId: string | null;
  playbookId: string;
  playbookCode: string;
  playbookName: string;
  versionId: string | null;
  versionNumber: number | null;
  source: string;
  status: string;
  errorCode: string | null;
  errorMessage: string;
  executor: PlaybookExecutorInfo | null;
  durationMs: number | null;
  credentialId: string | null;
  triggerType: PlaybookTriggerType | null;
  triggerId: string | null;
  createdBy: string;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}): PlaybookExecutionItem {
  return {
    id: row.id,
    traceId: row.traceId,
    parentExecutionId: row.parentExecutionId,
    playbookId: row.playbookId,
    playbookCode: row.playbookCode,
    playbookName: row.playbookName,
    versionId: row.versionId,
    versionNumber: row.versionNumber,
    source: row.source as PlaybookExecutionSource,
    status: row.status as PlaybookExecutionStatus,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    executor: row.executor,
    durationMs: row.durationMs,
    credentialId: row.credentialId,
    triggerType: row.triggerType,
    triggerId: row.triggerId,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
  };
}

export class DrizzlePlaybookExecutionRepository
  implements PlaybookExecutionRepository
{
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async create(input: CreatePlaybookExecutionInput): Promise<void> {
    const initialStatus = input.status ?? "created";
    await this.#db.insert(playbookInvocations).values({
      id: input.id,
      traceId: input.traceId,
      parentExecutionId: input.parentExecutionId ?? null,
      tenantId: input.tenantId,
      playbookId: input.playbookId,
      versionId: input.versionId,
      source: input.source,
      status: initialStatus,
      input: input.input,
      credentialId: input.credentialId ?? null,
      triggerType:
        input.triggerType ?? (input.credentialId ? "app_credential" : null),
      triggerId: input.triggerId ?? input.credentialId ?? null,
      createdBy: input.createdBy,
      ...(initialStatus === "running" ? { startedAt: new Date() } : {}),
    });
  }

  async markPending(tenantId: string, id: string): Promise<boolean> {
    const updated = await this.#db
      .update(playbookInvocations)
      .set({ status: "pending" })
      .where(
        and(
          eq(playbookInvocations.id, id),
          eq(playbookInvocations.tenantId, tenantId),
          eq(playbookInvocations.status, "created"),
        ),
      )
      .returning({ id: playbookInvocations.id });
    return updated.length > 0;
  }

  async markRunning(
    input: MarkPlaybookExecutionRunningInput,
  ): Promise<boolean> {
    const updated = await this.#db
      .update(playbookInvocations)
      .set({
        status: "running",
        executor: input.executor,
        startedAt: input.startedAt,
      })
      .where(
        and(
          eq(playbookInvocations.id, input.id),
          eq(playbookInvocations.tenantId, input.tenantId),
          inArray(playbookInvocations.status, ["created", "pending"]),
        ),
      )
      .returning({ id: playbookInvocations.id });
    return updated.length > 0;
  }

  async markCancelling(tenantId: string, id: string): Promise<boolean> {
    const updated = await this.#db
      .update(playbookInvocations)
      .set({ status: "cancelling" })
      .where(
        and(
          eq(playbookInvocations.id, id),
          eq(playbookInvocations.tenantId, tenantId),
          inArray(playbookInvocations.status, [
            "created",
            "pending",
            "running",
          ]),
        ),
      )
      .returning({ id: playbookInvocations.id });
    return updated.length > 0;
  }

  async finish(input: FinishPlaybookExecutionInput): Promise<boolean> {
    const updated = await this.#db
      .update(playbookInvocations)
      .set({
        status: input.status,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
        output: input.output,
        logs: input.logs,
        ...(input.executor !== null ? { executor: input.executor } : {}),
        durationMs: input.durationMs,
        ...(input.startedAt
          ? {
              startedAt: sql`COALESCE(${playbookInvocations.startedAt}, ${input.startedAt})`,
            }
          : {}),
        finishedAt: input.finishedAt,
      })
      .where(
        and(
          eq(playbookInvocations.id, input.id),
          eq(playbookInvocations.tenantId, input.tenantId),
          inArray(playbookInvocations.status, [...NON_TERMINAL_STATUSES]),
        ),
      )
      .returning({ id: playbookInvocations.id });
    return updated.length > 0;
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<PlaybookExecutionDetail | null> {
    const rows = await this.#db
      .select({
        ...ITEM_SELECT_COLUMNS,
        input: playbookInvocations.input,
        output: playbookInvocations.output,
        logs: playbookInvocations.logs,
      })
      .from(playbookInvocations)
      .innerJoin(playbooks, eq(playbookInvocations.playbookId, playbooks.id))
      .leftJoin(
        playbookVersions,
        eq(playbookInvocations.versionId, playbookVersions.id),
      )
      .where(
        and(
          eq(playbookInvocations.tenantId, tenantId),
          eq(playbookInvocations.id, id),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (!row) return null;

    return {
      ...toItem(row),
      input: row.input,
      output: row.output,
      logs: row.logs ?? [],
    };
  }

  async findStatusByIdGlobal(
    id: string,
  ): Promise<PlaybookExecutionStatusRecord | null> {
    const rows = await this.#db
      .select({
        id: playbookInvocations.id,
        tenantId: playbookInvocations.tenantId,
        playbookId: playbookInvocations.playbookId,
        status: playbookInvocations.status,
      })
      .from(playbookInvocations)
      .where(eq(playbookInvocations.id, id))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      tenantId: row.tenantId,
      playbookId: row.playbookId,
      status: row.status as PlaybookExecutionStatus,
    };
  }

  async listPage(
    filter: PlaybookExecutionListFilter,
  ): Promise<PaginatedResult<PlaybookExecutionItem>> {
    const conditions: SQL[] = [
      eq(playbookInvocations.tenantId, filter.tenantId),
    ];
    if (filter.playbookId) {
      conditions.push(eq(playbookInvocations.playbookId, filter.playbookId));
    }
    if (filter.versionId) {
      conditions.push(eq(playbookInvocations.versionId, filter.versionId));
    }
    if (filter.traceId) {
      conditions.push(eq(playbookInvocations.traceId, filter.traceId));
    }
    if (filter.status) {
      conditions.push(eq(playbookInvocations.status, filter.status));
    }
    if (filter.source) {
      conditions.push(eq(playbookInvocations.source, filter.source));
    }
    if (filter.createdBy !== undefined) {
      conditions.push(eq(playbookInvocations.createdBy, filter.createdBy));
    }
    if (filter.credentialId !== undefined) {
      conditions.push(
        eq(playbookInvocations.credentialId, filter.credentialId),
      );
    }
    if (filter.triggerType !== undefined) {
      conditions.push(eq(playbookInvocations.triggerType, filter.triggerType));
    }
    if (filter.triggerId !== undefined) {
      conditions.push(eq(playbookInvocations.triggerId, filter.triggerId));
    }
    if (filter.from) {
      conditions.push(gte(playbookInvocations.createdAt, filter.from));
    }
    if (filter.to) {
      conditions.push(lte(playbookInvocations.createdAt, filter.to));
    }
    if (filter.keyword) {
      const pattern = `%${escapeLike(filter.keyword)}%`;
      const kwCondition = or(
        ilike(playbooks.code, pattern),
        ilike(playbooks.name, pattern),
        ilike(playbookInvocations.createdBy, pattern),
        ilike(playbookInvocations.errorCode, pattern),
      );
      if (kwCondition) conditions.push(kwCondition);
    }

    const whereClause = and(...conditions);

    const [totalRow] = await this.#db
      .select({ value: count() })
      .from(playbookInvocations)
      .innerJoin(playbooks, eq(playbookInvocations.playbookId, playbooks.id))
      .where(whereClause);

    const rows = await this.#db
      .select(ITEM_SELECT_COLUMNS)
      .from(playbookInvocations)
      .innerJoin(playbooks, eq(playbookInvocations.playbookId, playbooks.id))
      .leftJoin(
        playbookVersions,
        eq(playbookInvocations.versionId, playbookVersions.id),
      )
      .where(whereClause)
      .orderBy(desc(playbookInvocations.createdAt))
      .limit(filter.pageSize)
      .offset((filter.page - 1) * filter.pageSize);

    return {
      items: rows.map(toItem),
      total: Number(totalRow?.value ?? 0),
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const deleted = await this.#db
      .delete(playbookInvocations)
      .where(lt(playbookInvocations.createdAt, cutoff))
      .returning({ id: playbookInvocations.id });
    return deleted.length;
  }
}

interface StoredInMemoryExecution {
  id: string;
  traceId: string;
  parentExecutionId: string | null;
  tenantId: string;
  playbookId: string;
  versionId: string | null;
  source: PlaybookExecutionSource;
  status: PlaybookExecutionStatus;
  errorCode: string | null;
  errorMessage: string;
  input: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  logs: PlaybookExecutionLog[];
  executor: PlaybookExecutorInfo | null;
  durationMs: number | null;
  credentialId: string | null;
  triggerType: PlaybookTriggerType | null;
  triggerId: string | null;
  createdBy: string;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

type PlaybookMetaResolver = (
  tenantId: string,
  playbookId: string,
  versionId: string | null,
) => {
  playbookCode: string;
  playbookName: string;
  versionNumber: number | null;
};

export class InMemoryPlaybookExecutionRepository
  implements PlaybookExecutionRepository
{
  readonly #rows = new Map<string, StoredInMemoryExecution>();
  readonly #playbookMetaResolver?: PlaybookMetaResolver;

  constructor(playbookMetaResolver?: PlaybookMetaResolver) {
    this.#playbookMetaResolver = playbookMetaResolver;
  }

  async create(input: CreatePlaybookExecutionInput): Promise<void> {
    const initialStatus = input.status ?? "created";
    const now = new Date();
    this.#rows.set(input.id, {
      id: input.id,
      traceId: input.traceId,
      parentExecutionId: input.parentExecutionId ?? null,
      tenantId: input.tenantId,
      playbookId: input.playbookId,
      versionId: input.versionId,
      source: input.source,
      status: initialStatus,
      errorCode: null,
      errorMessage: "",
      input: input.input,
      output: null,
      logs: [],
      executor: null,
      durationMs: null,
      credentialId: input.credentialId ?? null,
      triggerType:
        input.triggerType ?? (input.credentialId ? "app_credential" : null),
      triggerId: input.triggerId ?? input.credentialId ?? null,
      createdBy: input.createdBy,
      createdAt: now,
      startedAt: initialStatus === "running" ? now : null,
      finishedAt: null,
    });
  }

  async markPending(tenantId: string, id: string): Promise<boolean> {
    const existing = this.#rows.get(id);
    if (
      !existing ||
      existing.tenantId !== tenantId ||
      existing.status !== "created"
    ) {
      return false;
    }
    existing.status = "pending";
    return true;
  }

  async markRunning(
    input: MarkPlaybookExecutionRunningInput,
  ): Promise<boolean> {
    const existing = this.#rows.get(input.id);
    if (
      !existing ||
      existing.tenantId !== input.tenantId ||
      (existing.status !== "created" && existing.status !== "pending")
    ) {
      return false;
    }
    existing.status = "running";
    existing.executor = input.executor;
    existing.startedAt = input.startedAt;
    return true;
  }

  async markCancelling(tenantId: string, id: string): Promise<boolean> {
    const existing = this.#rows.get(id);
    if (
      !existing ||
      existing.tenantId !== tenantId ||
      (existing.status !== "created" &&
        existing.status !== "pending" &&
        existing.status !== "running")
    ) {
      return false;
    }
    existing.status = "cancelling";
    return true;
  }

  async finish(input: FinishPlaybookExecutionInput): Promise<boolean> {
    const existing = this.#rows.get(input.id);
    if (
      !existing ||
      existing.tenantId !== input.tenantId ||
      !NON_TERMINAL_STATUSES.includes(existing.status)
    ) {
      return false;
    }
    existing.status = input.status;
    existing.errorCode = input.errorCode;
    existing.errorMessage = input.errorMessage;
    existing.output = input.output;
    existing.logs = input.logs;
    if (input.executor !== null) {
      existing.executor = input.executor;
    }
    existing.durationMs = input.durationMs;
    if (!existing.startedAt && input.startedAt) {
      existing.startedAt = input.startedAt;
    }
    existing.finishedAt = input.finishedAt;
    return true;
  }

  #resolveMeta(row: StoredInMemoryExecution) {
    return (
      this.#playbookMetaResolver?.(
        row.tenantId,
        row.playbookId,
        row.versionId,
      ) ?? {
        playbookCode: "",
        playbookName: "",
        versionNumber: null,
      }
    );
  }

  async findById(
    tenantId: string,
    id: string,
  ): Promise<PlaybookExecutionDetail | null> {
    const row = this.#rows.get(id);
    if (!row || row.tenantId !== tenantId) return null;
    const meta = this.#resolveMeta(row);
    return {
      ...toItem({ ...row, ...meta }),
      input: row.input,
      output: row.output,
      logs: row.logs,
    };
  }

  async findStatusByIdGlobal(
    id: string,
  ): Promise<PlaybookExecutionStatusRecord | null> {
    const row = this.#rows.get(id);
    if (!row) return null;
    return {
      id: row.id,
      tenantId: row.tenantId,
      playbookId: row.playbookId,
      status: row.status,
    };
  }

  async listPage(
    filter: PlaybookExecutionListFilter,
  ): Promise<PaginatedResult<PlaybookExecutionItem>> {
    const keyword = filter.keyword?.toLowerCase();
    const matched = [...this.#rows.values()]
      .filter((row) => {
        if (row.tenantId !== filter.tenantId) return false;
        if (filter.playbookId && row.playbookId !== filter.playbookId) {
          return false;
        }
        if (filter.versionId && row.versionId !== filter.versionId) {
          return false;
        }
        if (filter.traceId && row.traceId !== filter.traceId) {
          return false;
        }
        if (filter.status && row.status !== filter.status) return false;
        if (filter.source && row.source !== filter.source) return false;
        if (
          filter.createdBy !== undefined &&
          row.createdBy !== filter.createdBy
        ) {
          return false;
        }
        if (
          filter.credentialId !== undefined &&
          row.credentialId !== filter.credentialId
        ) {
          return false;
        }
        if (filter.from && row.createdAt.getTime() < filter.from.getTime()) {
          return false;
        }
        if (filter.to && row.createdAt.getTime() > filter.to.getTime()) {
          return false;
        }
        if (keyword) {
          const meta = this.#resolveMeta(row);
          const hay = [
            meta.playbookCode,
            meta.playbookName,
            row.createdBy,
            row.errorCode ?? "",
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(keyword)) return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const start = (filter.page - 1) * filter.pageSize;
    const pageRows = matched.slice(start, start + filter.pageSize);
    return {
      items: pageRows.map((row) =>
        toItem({ ...row, ...this.#resolveMeta(row) }),
      ),
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    let deleted = 0;
    for (const [id, row] of this.#rows.entries()) {
      if (row.createdAt.getTime() < cutoff.getTime()) {
        this.#rows.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }
}
