import type {
  PaginatedResult,
  PlaybookExecutionDetail,
  PlaybookExecutionItem,
  PlaybookExecutionLog,
  PlaybookExecutionSource,
  PlaybookExecutionStatus,
  PlaybookExecutorInfo,
} from "@pc/shared";
import {
  type SQL,
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  lt,
  lte,
  or,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { escapeLike } from "../db/query.ts";
import {
  playbookInvocations,
  playbookVersions,
  playbooks,
} from "../db/schema.ts";

export interface CreatePlaybookExecutionInput {
  readonly id: string;
  readonly traceId: string;
  readonly parentExecutionId?: string | null;
  readonly tenantId: string;
  readonly playbookId: string;
  readonly versionId: string | null;
  readonly source: PlaybookExecutionSource;
  readonly input: Record<string, unknown> | null;
  readonly createdBy: string;
}

export interface FinishPlaybookExecutionInput {
  readonly id: string;
  readonly tenantId: string;
  readonly status: Exclude<PlaybookExecutionStatus, "running">;
  readonly errorCode: string | null;
  readonly errorMessage: string;
  readonly output: Record<string, unknown> | null;
  readonly logs: PlaybookExecutionLog[];
  readonly executor: PlaybookExecutorInfo | null;
  readonly durationMs: number | null;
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
  readonly keyword?: string;
  readonly from?: Date;
  readonly to?: Date;
}

export interface PlaybookExecutionRepository {
  create(input: CreatePlaybookExecutionInput): Promise<void>;
  finish(input: FinishPlaybookExecutionInput): Promise<void>;
  findById(
    tenantId: string,
    id: string,
  ): Promise<PlaybookExecutionDetail | null>;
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
  createdBy: playbookInvocations.createdBy,
  createdAt: playbookInvocations.createdAt,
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
  createdBy: string;
  createdAt: Date;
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
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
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
    await this.#db.insert(playbookInvocations).values({
      id: input.id,
      traceId: input.traceId,
      parentExecutionId: input.parentExecutionId ?? null,
      tenantId: input.tenantId,
      playbookId: input.playbookId,
      versionId: input.versionId,
      source: input.source,
      status: "running",
      input: input.input,
      createdBy: input.createdBy,
    });
  }

  async finish(input: FinishPlaybookExecutionInput): Promise<void> {
    await this.#db
      .update(playbookInvocations)
      .set({
        status: input.status,
        errorCode: input.errorCode,
        errorMessage: input.errorMessage,
        output: input.output,
        logs: input.logs,
        executor: input.executor,
        durationMs: input.durationMs,
        finishedAt: input.finishedAt,
      })
      .where(
        and(
          eq(playbookInvocations.id, input.id),
          eq(playbookInvocations.tenantId, input.tenantId),
        ),
      );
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
  createdBy: string;
  createdAt: Date;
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
    this.#rows.set(input.id, {
      id: input.id,
      traceId: input.traceId,
      parentExecutionId: input.parentExecutionId ?? null,
      tenantId: input.tenantId,
      playbookId: input.playbookId,
      versionId: input.versionId,
      source: input.source,
      status: "running",
      errorCode: null,
      errorMessage: "",
      input: input.input,
      output: null,
      logs: [],
      executor: null,
      durationMs: null,
      createdBy: input.createdBy,
      createdAt: new Date(),
      finishedAt: null,
    });
  }

  async finish(input: FinishPlaybookExecutionInput): Promise<void> {
    const existing = this.#rows.get(input.id);
    if (!existing || existing.tenantId !== input.tenantId) return;
    existing.status = input.status;
    existing.errorCode = input.errorCode;
    existing.errorMessage = input.errorMessage;
    existing.output = input.output;
    existing.logs = input.logs;
    existing.executor = input.executor;
    existing.durationMs = input.durationMs;
    existing.finishedAt = input.finishedAt;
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
