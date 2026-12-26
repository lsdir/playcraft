import {
  type ConnectorDetail,
  type ConnectorGrantItem,
  type ConnectorItem,
  type PaginatedResult,
  isSystemAdmin,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import type { AgentBuildService } from "../agent-build/service.ts";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import type { ConnectorService } from "../connector/service.ts";
import {
  parseConnectorStatusFilter,
  parseConnectorTypeFilter,
} from "../connector/validation.ts";

export interface ConnectorRoutesOptions {
  readonly connectorService: ConnectorService;
  readonly agentBuildService?: AgentBuildService;
  readonly guards: AuthGuards;
}

export function registerConnectorRoutes(
  app: FastifyInstance,
  options: ConnectorRoutesOptions,
): void {
  const { connectorService, agentBuildService, guards } = options;

  app.get<{
    Querystring: {
      keyword?: string;
      type?: string;
      status?: string;
      usableOnly?: string;
      page?: string;
      pageSize?: string;
    };
  }>(
    "/api/connectors",
    {
      preHandler: guards.requireAnyPermission([
        "connector:read",
        "connector:use",
      ]),
    },
    async (request): Promise<PaginatedResult<ConnectorItem>> => {
      const tenantId = requireTenantId(request);
      const { keyword, type, status, usableOnly, page, pageSize } =
        request.query;
      const user = request.authUser;
      const canReadAll =
        user !== undefined &&
        (isSystemAdmin(user.username) ||
          user.permissions.includes("connector:write"));
      const hasReadOnly = Boolean(user?.permissions.includes("connector:read"));
      const shouldFilterByGrants =
        user !== undefined &&
        !canReadAll &&
        (usableOnly === "true" || !hasReadOnly);

      const result = await connectorService.listConnectors(tenantId, {
        keyword,
        type: parseConnectorTypeFilter(type),
        status: parseConnectorStatusFilter(status),
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
        ...(shouldFilterByGrants
          ? {
              accessFilter: {
                userId: user.id,
                roleIds: user.roles.map((r) => r.id),
              },
            }
          : {}),
      });
      if (!agentBuildService) return result;
      return {
        ...result,
        items: await agentBuildService.attachLatestConnectorJobs(
          tenantId,
          result.items,
        ),
      };
    },
  );

  app.post<{
    Body: {
      code?: unknown;
      name?: unknown;
      description?: unknown;
      icon?: unknown;
      type?: unknown;
    };
  }>(
    "/api/connectors",
    {
      preHandler: guards.requirePermission("connector:write"),
      config: {
        audit: {
          action: "connector.create",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<ConnectorDetail> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      const created = await connectorService.createConnector(
        tenantId,
        actor,
        request.body ?? {},
      );
      return reply.status(201).send(created);
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/connectors/:id",
    { preHandler: guards.requirePermission("connector:read") },
    async (request): Promise<ConnectorDetail> => {
      const tenantId = requireTenantId(request);
      return connectorService.getConnectorDetail(tenantId, request.params.id);
    },
  );

  app.patch<{
    Params: { id: string };
    Body: {
      name?: unknown;
      description?: unknown;
      icon?: unknown;
      status?: unknown;
      draft?: unknown;
    };
  }>(
    "/api/connectors/:id",
    {
      preHandler: guards.requirePermission("connector:write"),
      config: {
        audit: {
          action: "connector.update",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<ConnectorDetail> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      return connectorService.updateConnector(
        tenantId,
        request.params.id,
        actor,
        request.body ?? {},
      );
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/connectors/:id",
    {
      preHandler: guards.requirePermission("connector:write"),
      config: {
        audit: {
          action: "connector.delete",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<void> => {
      const tenantId = requireTenantId(request);
      await connectorService.deleteConnector(tenantId, request.params.id);
      return reply.status(204).send();
    },
  );

  app.post<{ Params: { id: string }; Body: { changelog?: string } }>(
    "/api/connectors/:id/publish",
    {
      preHandler: guards.requirePermission("connector:write"),
      config: {
        audit: {
          action: "connector.publish",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<ConnectorDetail> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      const changelog =
        typeof request.body?.changelog === "string"
          ? request.body.changelog
          : "";
      return connectorService.publishConnector(
        tenantId,
        request.params.id,
        actor,
        changelog,
      );
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/connectors/:id/reset-draft",
    {
      preHandler: guards.requirePermission("connector:write"),
      config: {
        audit: {
          action: "connector.reset_draft",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<ConnectorDetail> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      return connectorService.resetDraft(tenantId, request.params.id, actor);
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/connectors/:id/grants",
    { preHandler: guards.requirePermission("connector:write") },
    async (request): Promise<ConnectorGrantItem[]> => {
      const tenantId = requireTenantId(request);
      return connectorService.listGrants(tenantId, request.params.id);
    },
  );

  app.post<{
    Params: { id: string };
    Body: { subjectType?: unknown; subjectId?: unknown };
  }>(
    "/api/connectors/:id/grants",
    {
      preHandler: guards.requirePermission("connector:write"),
      config: {
        audit: {
          action: "connector.grant_add",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<ConnectorGrantItem> => {
      const tenantId = requireTenantId(request);
      const actor = request.authUser?.username ?? "unknown";
      const grant = await connectorService.addGrant(
        tenantId,
        request.params.id,
        actor,
        request.body ?? {},
      );
      return reply.status(201).send(grant);
    },
  );

  app.delete<{
    Params: { id: string; subjectType: string; subjectId: string };
  }>(
    "/api/connectors/:id/grants/:subjectType/:subjectId",
    {
      preHandler: guards.requirePermission("connector:write"),
      config: {
        audit: {
          action: "connector.grant_remove",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<void> => {
      const tenantId = requireTenantId(request);
      await connectorService.removeGrant(
        tenantId,
        request.params.id,
        request.params.subjectType,
        request.params.subjectId,
      );
      return reply.status(204).send();
    },
  );

  app.post<{
    Params: { id: string };
    Body: { config?: unknown; params?: unknown };
  }>(
    "/api/connectors/:id/test",
    {
      preHandler: guards.requirePermission("connector:write"),
      config: {
        audit: {
          action: "connector.test",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request) => {
      const tenantId = requireTenantId(request);
      return connectorService.testConnector(
        tenantId,
        request.params.id,
        request.body ?? {},
      );
    },
  );
}
