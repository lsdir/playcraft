import {
  type CreatePlaybookScheduleRequest,
  type PaginatedResult,
  type PlaybookScheduleItem,
  SCHEDULE_TYPES,
  type ScheduleType,
  type UpdatePlaybookScheduleRequest,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import {
  normalizePage,
  normalizePageSize,
  normalizeSearchTerm,
} from "../db/query.ts";
import { AppError } from "../errors.ts";
import type { PlaybookScheduleService } from "../playbook-schedule/service.ts";

export interface PlaybookScheduleRoutesOptions {
  readonly playbookScheduleService: PlaybookScheduleService;
  readonly guards: AuthGuards;
}

function parseOptionalBoolean(raw: string | undefined): boolean | undefined {
  const trimmed = raw?.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  throw new AppError(400, "INVALID_ENABLED_FILTER", "非法的启用状态筛选值");
}

function parseOptionalScheduleType(
  raw: string | undefined,
): ScheduleType | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if ((SCHEDULE_TYPES as readonly string[]).includes(trimmed)) {
    return trimmed as ScheduleType;
  }
  throw new AppError(400, "INVALID_SCHEDULE_TYPE", "非法的调度类型筛选值");
}

export function registerPlaybookScheduleRoutes(
  app: FastifyInstance,
  options: PlaybookScheduleRoutesOptions,
): void {
  const { playbookScheduleService, guards } = options;

  app.get<{
    Querystring: {
      keyword?: string;
      playbookId?: string;
      scheduleType?: string;
      enabled?: string;
      page?: string;
      pageSize?: string;
    };
  }>(
    "/api/playbook-schedules",
    { preHandler: guards.requirePermission("playbook:read") },
    async (request): Promise<PaginatedResult<PlaybookScheduleItem>> => {
      const tenantId = requireTenantId(request);
      return playbookScheduleService.listSchedules({
        tenantId,
        page: normalizePage(request.query.page),
        pageSize: normalizePageSize(request.query.pageSize),
        keyword: normalizeSearchTerm(request.query.keyword),
        playbookId: request.query.playbookId?.trim() || undefined,
        scheduleType: parseOptionalScheduleType(request.query.scheduleType),
        enabled: parseOptionalBoolean(request.query.enabled),
      });
    },
  );

  app.post<{ Body: CreatePlaybookScheduleRequest }>(
    "/api/playbook-schedules",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook_schedule.create",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<PlaybookScheduleItem> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      const created = await playbookScheduleService.createSchedule(
        tenantId,
        actor,
        request.body,
      );
      return reply.status(201).send(created);
    },
  );

  app.patch<{
    Params: { id: string };
    Body: UpdatePlaybookScheduleRequest;
  }>(
    "/api/playbook-schedules/:id",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook_schedule.update",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<PlaybookScheduleItem> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      return playbookScheduleService.updateSchedule(
        tenantId,
        request.params.id,
        actor,
        request.body ?? {},
      );
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/playbook-schedules/:id",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook_schedule.delete",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ ok: true }> => {
      const tenantId = requireTenantId(request);
      await playbookScheduleService.deleteSchedule(tenantId, request.params.id);
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/playbook-schedules/:id/trigger",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook_schedule.trigger",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ executionId: string; traceId: string }> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      return playbookScheduleService.triggerNow(
        tenantId,
        request.params.id,
        actor,
      );
    },
  );
}
