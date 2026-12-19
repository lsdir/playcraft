import type {
  OperationLogItem,
  OperationLogOutcome,
  PaginatedResult,
} from "@pc/shared";
import {
  type SQL,
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  isNull,
  lte,
  or,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { escapeLike } from "../db/query.ts";
import { operationLogs } from "../db/schema.ts";

export interface CreateOperationLogInput {
  readonly tenantId: string | null;
  readonly action: string;
  readonly userId: string | null;
  readonly username: string;
  readonly method: string;
  readonly path: string;
  readonly statusCode: number;
  readonly outcome: OperationLogOutcome;
  readonly errorCode: string;
  readonly durationMs: number;
  readonly ip: string;
  readonly userAgent: string;
  readonly requestBody: unknown | null;
  readonly responseBody: unknown | null;
}

export interface OperationLogListFilter {
  readonly tenantId: string;
  readonly includeNullTenant?: boolean;
  readonly page: number;
  readonly pageSize: number;
  readonly action?: string;
  readonly username?: string;
  readonly outcome?: OperationLogOutcome;
  readonly from?: Date;
  readonly to?: Date;
}

export interface OperationLogRepository {
  create(input: CreateOperationLogInput): Promise<void>;
  list(
    filter: OperationLogListFilter,
  ): Promise<PaginatedResult<OperationLogItem>>;
}

export class PgOperationLogRepository implements OperationLogRepository {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  async create(input: CreateOperationLogInput): Promise<void> {
    await this.#db.insert(operationLogs).values({
      tenantId: input.tenantId,
      action: input.action,
      userId: input.userId,
      username: input.username,
      method: input.method,
      path: input.path,
      statusCode: input.statusCode,
      outcome: input.outcome,
      errorCode: input.errorCode,
      durationMs: input.durationMs,
      ip: input.ip,
      userAgent: input.userAgent,
      requestBody: input.requestBody,
      responseBody: input.responseBody,
    });
  }

  async list(
    filter: OperationLogListFilter,
  ): Promise<PaginatedResult<OperationLogItem>> {
    const tenantCondition = filter.includeNullTenant
      ? or(
          eq(operationLogs.tenantId, filter.tenantId),
          isNull(operationLogs.tenantId),
        )
      : eq(operationLogs.tenantId, filter.tenantId);
    const conditions: SQL[] = tenantCondition ? [tenantCondition] : [];
    if (filter.action) {
      conditions.push(eq(operationLogs.action, filter.action));
    }
    if (filter.username) {
      conditions.push(
        ilike(operationLogs.username, `%${escapeLike(filter.username)}%`),
      );
    }
    if (filter.outcome) {
      conditions.push(eq(operationLogs.outcome, filter.outcome));
    }
    if (filter.from) {
      conditions.push(gte(operationLogs.createdAt, filter.from));
    }
    if (filter.to) {
      conditions.push(lte(operationLogs.createdAt, filter.to));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const offset = (filter.page - 1) * filter.pageSize;

    const [countRows, rows] = await Promise.all([
      this.#db
        .select({ total: count() })
        .from(operationLogs)
        .where(whereClause),
      this.#db
        .select()
        .from(operationLogs)
        .where(whereClause)
        .orderBy(desc(operationLogs.createdAt), desc(operationLogs.id))
        .limit(filter.pageSize)
        .offset(offset),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        tenantId: row.tenantId,
        action: row.action,
        userId: row.userId,
        username: row.username,
        method: row.method,
        path: row.path,
        statusCode: row.statusCode,
        outcome: row.outcome,
        errorCode: row.errorCode,
        durationMs: row.durationMs,
        ip: row.ip,
        userAgent: row.userAgent,
        requestBody: row.requestBody ?? null,
        responseBody: row.responseBody ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      total: Number(countRows[0]?.total ?? 0),
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }
}
