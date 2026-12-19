import type {
  AddTenantMemberRequest,
  CreateTenantRequest,
  PaginatedResult,
  TenantItem,
  TenantMemberItem,
  TenantStatus,
  UpdateTenantRequest,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import type { AuthGuards } from "../auth/guards.ts";
import type { AuthService } from "../auth/service.ts";

export interface TenantRoutesOptions {
  readonly authService: AuthService;
  readonly guards: AuthGuards;
}

interface ListTenantsQuerystring {
  code?: string;
  name?: string;
  status?: string;
  page?: string;
  pageSize?: string;
}

export function registerTenantRoutes(
  app: FastifyInstance,
  options: TenantRoutesOptions,
): void {
  const { authService, guards } = options;

  app.get<{ Querystring: ListTenantsQuerystring }>(
    "/api/admin/tenants",
    { preHandler: guards.requirePermission("tenant:read") },
    async (request): Promise<PaginatedResult<TenantItem>> => {
      const { code, name, status, page, pageSize } = request.query;
      return authService.listTenants({
        code,
        name,
        status: status as TenantStatus | undefined,
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      });
    },
  );

  app.post<{ Body: CreateTenantRequest }>(
    "/api/admin/tenants",
    {
      preHandler: guards.requirePermission("tenant:write"),
      config: {
        audit: {
          action: "tenant.create",
          saveRequest: true,
          saveResponse: true,
        },
      },
    },
    async (request, reply): Promise<{ tenant: TenantItem }> => {
      const tenant = await authService.createTenant(
        request.body ?? ({} as CreateTenantRequest),
      );
      return reply.status(201).send({ tenant });
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateTenantRequest }>(
    "/api/admin/tenants/:id",
    {
      preHandler: guards.requirePermission("tenant:write"),
      config: {
        audit: {
          action: "tenant.update",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ tenant: TenantItem }> => {
      const tenant = await authService.updateTenant(
        request.params.id,
        request.body ?? ({} as UpdateTenantRequest),
      );
      return { tenant };
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/admin/tenants/:id/members",
    { preHandler: guards.requirePermission("tenant:read") },
    async (request): Promise<{ items: TenantMemberItem[] }> => {
      const items = await authService.listTenantMembers(request.params.id);
      return { items };
    },
  );

  app.post<{ Params: { id: string }; Body: AddTenantMemberRequest }>(
    "/api/admin/tenants/:id/members",
    {
      preHandler: guards.requirePermission("tenant:write"),
      config: {
        audit: {
          action: "tenant.add_member",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<{ items: TenantMemberItem[] }> => {
      const items = await authService.addTenantMember(
        request.params.id,
        request.body ?? ({} as AddTenantMemberRequest),
      );
      return reply.status(201).send({ items });
    },
  );

  app.delete<{ Params: { id: string; userId: string } }>(
    "/api/admin/tenants/:id/members/:userId",
    {
      preHandler: guards.requirePermission("tenant:write"),
      config: {
        audit: {
          action: "tenant.remove_member",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ ok: true }> => {
      await authService.removeTenantMember(
        request.params.id,
        request.params.userId,
      );
      return { ok: true };
    },
  );
}
