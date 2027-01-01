import type {
  CreateVariableAppRequest,
  CreateVariableRequest,
  PaginatedResult,
  UpdateVariableAppRequest,
  UpdateVariableRequest,
  VariableAppItem,
  VariableItem,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import { AppError } from "../errors.ts";
import type { VariableService } from "../variable/service.ts";

export interface VariableRoutesOptions {
  readonly variableService: VariableService;
  readonly guards: AuthGuards;
}

function parseOptionalBoolean(raw: string | undefined): boolean | undefined {
  const trimmed = raw?.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  throw new AppError(400, "INVALID_ENCRYPTED_FILTER", "非法的加密筛选值");
}

export function registerVariableRoutes(
  app: FastifyInstance,
  options: VariableRoutesOptions,
): void {
  const { variableService, guards } = options;

  app.get<{
    Querystring: {
      name?: string;
      code?: string;
      page?: string;
      pageSize?: string;
    };
  }>(
    "/api/variables/apps",
    { preHandler: guards.requirePermission("variable:read") },
    async (request): Promise<PaginatedResult<VariableAppItem>> => {
      const tenantId = requireTenantId(request);
      return variableService.listApps(tenantId, {
        name: request.query.name,
        code: request.query.code,
        page: request.query.page ? Number(request.query.page) : undefined,
        pageSize: request.query.pageSize
          ? Number(request.query.pageSize)
          : undefined,
      });
    },
  );

  app.post<{ Body: CreateVariableAppRequest }>(
    "/api/variables/apps",
    {
      preHandler: guards.requirePermission("variable:write"),
      config: {
        audit: {
          action: "variable_app.create",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<VariableAppItem> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      const created = await variableService.createApp(
        tenantId,
        actor,
        request.body,
      );
      return reply.status(201).send(created);
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/variables/apps/:id",
    { preHandler: guards.requirePermission("variable:read") },
    async (request): Promise<VariableAppItem> => {
      const tenantId = requireTenantId(request);
      return variableService.getApp(tenantId, request.params.id);
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateVariableAppRequest }>(
    "/api/variables/apps/:id",
    {
      preHandler: guards.requirePermission("variable:write"),
      config: {
        audit: {
          action: "variable_app.update",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<VariableAppItem> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      return variableService.updateApp(
        tenantId,
        request.params.id,
        actor,
        request.body ?? {},
      );
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/variables/apps/:id",
    {
      preHandler: guards.requirePermission("variable:write"),
      config: {
        audit: {
          action: "variable_app.delete",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<void> => {
      const tenantId = requireTenantId(request);
      await variableService.deleteApp(tenantId, request.params.id);
      return reply.status(204).send();
    },
  );

  app.get<{
    Params: { appId: string };
    Querystring: {
      key?: string;
      encrypted?: string;
      page?: string;
      pageSize?: string;
    };
  }>(
    "/api/variables/apps/:appId/items",
    { preHandler: guards.requirePermission("variable:read") },
    async (request): Promise<PaginatedResult<VariableItem>> => {
      const tenantId = requireTenantId(request);
      return variableService.listVariables(tenantId, request.params.appId, {
        key: request.query.key,
        encrypted: parseOptionalBoolean(request.query.encrypted),
        page: request.query.page ? Number(request.query.page) : undefined,
        pageSize: request.query.pageSize
          ? Number(request.query.pageSize)
          : undefined,
      });
    },
  );

  app.post<{ Params: { appId: string }; Body: CreateVariableRequest }>(
    "/api/variables/apps/:appId/items",
    {
      preHandler: guards.requirePermission("variable:write"),
      config: {
        audit: {
          action: "variable.create",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<VariableItem> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      const created = await variableService.createVariable(
        tenantId,
        request.params.appId,
        actor,
        request.body,
      );
      return reply.status(201).send(created);
    },
  );

  app.patch<{
    Params: { appId: string; id: string };
    Body: UpdateVariableRequest;
  }>(
    "/api/variables/apps/:appId/items/:id",
    {
      preHandler: guards.requirePermission("variable:write"),
      config: {
        audit: {
          action: "variable.update",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<VariableItem> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      return variableService.updateVariable(
        tenantId,
        request.params.appId,
        request.params.id,
        actor,
        request.body ?? {},
      );
    },
  );

  app.delete<{ Params: { appId: string; id: string } }>(
    "/api/variables/apps/:appId/items/:id",
    {
      preHandler: guards.requirePermission("variable:write"),
      config: {
        audit: {
          action: "variable.delete",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<void> => {
      const tenantId = requireTenantId(request);
      await variableService.deleteVariable(
        tenantId,
        request.params.appId,
        request.params.id,
      );
      return reply.status(204).send();
    },
  );
}
