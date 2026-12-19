import {
  DEFAULT_TENANT_CODE,
  OPERATION_LOG_OUTCOMES,
  type OperationLogItem,
  type OperationLogOutcome,
  type PaginatedResult,
  isSystemAdmin,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import {
  normalizePage,
  normalizePageSize,
  normalizeSearchTerm,
} from "../db/query.ts";
import { AppError } from "../errors.ts";
import type { OperationLogRepository } from "../operation-log/repository.ts";

export interface OperationLogRoutesOptions {
  readonly operationLogRepository: OperationLogRepository;
  readonly guards: AuthGuards;
}

interface ListOperationLogsQuerystring {
  action?: string;
  username?: string;
  outcome?: string;
  from?: string;
  to?: string;
  page?: string;
  pageSize?: string;
}

export function registerOperationLogRoutes(
  app: FastifyInstance,
  options: OperationLogRoutesOptions,
): void {
  const { operationLogRepository, guards } = options;

  app.get<{ Querystring: ListOperationLogsQuerystring }>(
    "/api/admin/operation-logs",
    { preHandler: guards.requirePermission("operation_log:read") },
    async (request): Promise<PaginatedResult<OperationLogItem>> => {
      const tenantId = requireTenantId(request);
      const { action, username, outcome, from, to, page, pageSize } =
        request.query;
      const includeNullTenant = Boolean(
        request.authUser &&
          isSystemAdmin(request.authUser.username) &&
          request.authUser.currentTenant?.code === DEFAULT_TENANT_CODE,
      );

      return operationLogRepository.list({
        tenantId,
        includeNullTenant,
        page: normalizePage(page),
        pageSize: normalizePageSize(pageSize),
        action: normalizeSearchTerm(action),
        username: normalizeSearchTerm(username),
        outcome: parseOptionalOutcome(outcome),
        from: parseOptionalDate(from),
        to: parseOptionalDate(to),
      });
    },
  );
}

function parseOptionalOutcome(
  raw: string | undefined,
): OperationLogOutcome | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (!OPERATION_LOG_OUTCOMES.includes(trimmed as OperationLogOutcome)) {
    throw new AppError(400, "INVALID_OUTCOME", "非法的执行结果筛选值");
  }
  return trimmed as OperationLogOutcome;
}

function parseOptionalDate(raw: string | undefined): Date | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    throw new AppError(400, "INVALID_DATE_RANGE", "非法的时间筛选格式");
  }
  return date;
}
