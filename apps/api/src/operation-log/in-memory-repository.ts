import { randomUUID } from "node:crypto";
import type { OperationLogItem, PaginatedResult } from "@af/shared";
import type {
  CreateOperationLogInput,
  OperationLogListFilter,
  OperationLogRepository,
} from "./repository.ts";

interface StoredOperationLog extends OperationLogItem {
  readonly createdAtMs: number;
}

/**
 * In-memory test double for unit and route integration tests only.
 * Production code must use PgOperationLogRepository.
 */
export class InMemoryOperationLogRepository implements OperationLogRepository {
  readonly #records: StoredOperationLog[] = [];

  async create(input: CreateOperationLogInput): Promise<void> {
    const now = new Date();
    this.#records.push({
      id: randomUUID(),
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
      createdAt: now.toISOString(),
      createdAtMs: now.getTime(),
    });
  }

  async list(
    filter: OperationLogListFilter,
  ): Promise<PaginatedResult<OperationLogItem>> {
    const usernameQ = filter.username?.toLowerCase();
    const fromMs = filter.from?.getTime();
    const toMs = filter.to?.getTime();

    const matched = this.#records
      .filter((item) => {
        const tenantMatched =
          item.tenantId === filter.tenantId ||
          (Boolean(filter.includeNullTenant) && item.tenantId === null);
        if (!tenantMatched) return false;
        if (filter.action && item.action !== filter.action) return false;
        if (usernameQ && !item.username.toLowerCase().includes(usernameQ)) {
          return false;
        }
        if (filter.outcome && item.outcome !== filter.outcome) return false;
        if (fromMs !== undefined && item.createdAtMs < fromMs) return false;
        if (toMs !== undefined && item.createdAtMs > toMs) return false;
        return true;
      })
      .sort(
        (a, b) => b.createdAtMs - a.createdAtMs || b.id.localeCompare(a.id),
      );

    const offset = (filter.page - 1) * filter.pageSize;
    const items = matched
      .slice(offset, offset + filter.pageSize)
      .map(({ createdAtMs: _ignore, ...item }) => item);

    return {
      items,
      total: matched.length,
      page: filter.page,
      pageSize: filter.pageSize,
    };
  }
}
