import {
  PLAYBOOK_EXECUTION_SOURCES,
  PLAYBOOK_EXECUTION_STATUSES,
  PLAYBOOK_TRIGGER_TYPES,
  type PaginatedResult,
  type PlaybookExecutionDetail,
  type PlaybookExecutionItem,
  type PlaybookExecutionSource,
  type PlaybookExecutionStatus,
  type PlaybookTriggerType,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import {
  normalizePage,
  normalizePageSize,
  normalizeSearchTerm,
} from "../db/query.ts";
import { AppError } from "../errors.ts";
import type { PlaybookExecutionRepository } from "../playbook/execution-repository.ts";
import type { PlaybookService } from "../playbook/service.ts";

export interface PlaybookExecutionRoutesOptions {
  readonly playbookExecutionRepository: PlaybookExecutionRepository;
  readonly playbookService?: PlaybookService;
  readonly guards: AuthGuards;
}

interface ListPlaybookExecutionsQuerystring {
  playbookId?: string;
  versionId?: string;
  traceId?: string;
  status?: string;
  source?: string;
  triggerType?: string;
  triggerId?: string;
  keyword?: string;
  from?: string;
  to?: string;
  page?: string;
  pageSize?: string;
}

export function registerPlaybookExecutionRoutes(
  app: FastifyInstance,
  options: PlaybookExecutionRoutesOptions,
): void {
  const { playbookExecutionRepository, playbookService, guards } = options;

  app.get<{ Querystring: ListPlaybookExecutionsQuerystring }>(
    "/api/playbook-executions",
    { preHandler: guards.requirePermission("playbook_execution:read") },
    async (request): Promise<PaginatedResult<PlaybookExecutionItem>> => {
      const tenantId = requireTenantId(request);
      const {
        playbookId,
        versionId,
        traceId,
        status,
        source,
        triggerType,
        triggerId,
        keyword,
        from,
        to,
        page,
        pageSize,
      } = request.query;

      return playbookExecutionRepository.listPage({
        tenantId,
        page: normalizePage(page),
        pageSize: normalizePageSize(pageSize),
        playbookId: normalizeOptionalId(playbookId),
        versionId: normalizeOptionalId(versionId),
        traceId: normalizeOptionalId(traceId),
        status: parseOptionalEnum<PlaybookExecutionStatus>(
          status,
          PLAYBOOK_EXECUTION_STATUSES,
          "INVALID_STATUS",
          "非法的执行状态筛选值",
        ),
        source: parseOptionalEnum<PlaybookExecutionSource>(
          source,
          PLAYBOOK_EXECUTION_SOURCES,
          "INVALID_SOURCE",
          "非法的触发来源筛选值",
        ),
        triggerType: parseOptionalEnum<PlaybookTriggerType>(
          triggerType,
          PLAYBOOK_TRIGGER_TYPES,
          "INVALID_TRIGGER_TYPE",
          "非法的发起方类型筛选值",
        ),
        triggerId: normalizeOptionalId(triggerId),
        keyword: normalizeSearchTerm(keyword),
        from: parseOptionalDate(from),
        to: parseOptionalDate(to),
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/playbook-executions/:id",
    { preHandler: guards.requirePermission("playbook_execution:read") },
    async (request): Promise<PlaybookExecutionDetail> => {
      const tenantId = requireTenantId(request);
      const detail = await playbookExecutionRepository.findById(
        tenantId,
        request.params.id,
      );
      if (!detail) {
        throw new AppError(404, "EXECUTION_NOT_FOUND", "执行记录不存在");
      }
      return detail;
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/playbook-executions/:id/cancel",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook.execution.cancel",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<PlaybookExecutionDetail> => {
      if (!playbookService) {
        throw new AppError(
          503,
          "RUNTIME_UNAVAILABLE",
          "剧本运行时服务尚未配置",
        );
      }
      const tenantId = requireTenantId(request);
      return playbookService.cancelExecution(tenantId, request.params.id);
    },
  );
}

function normalizeOptionalId(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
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
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    throw new AppError(400, "INVALID_DATE_RANGE", "非法的时间筛选格式");
  }
  return date;
}
