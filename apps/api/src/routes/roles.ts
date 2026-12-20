import {
  type CreateRoleRequest,
  DEFAULT_TENANT_CODE,
  type PaginatedResult,
  type PermissionDefinition,
  type RoleItem,
  type UpdateRoleRequest,
  isSystemAdmin,
} from "@pc/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import type { AuthService } from "../auth/service.ts";

function canManagePlatformPermissions(request: FastifyRequest): boolean {
  return Boolean(
    request.authUser &&
      isSystemAdmin(request.authUser.username) &&
      request.authUser.currentTenant?.code === DEFAULT_TENANT_CODE,
  );
}

export interface RoleRoutesOptions {
  readonly authService: AuthService;
  readonly guards: AuthGuards;
}

interface ListRolesQuerystring {
  code?: string;
  page?: string;
  pageSize?: string;
}

export function registerRoleRoutes(
  app: FastifyInstance,
  options: RoleRoutesOptions,
): void {
  const { authService, guards } = options;

  app.get(
    "/api/admin/permissions",
    { preHandler: guards.requirePermission("role:read") },
    async (request): Promise<{ permissions: PermissionDefinition[] }> => {
      const permissions = await authService.listPermissions(
        canManagePlatformPermissions(request),
      );
      return { permissions };
    },
  );

  app.get<{ Querystring: ListRolesQuerystring }>(
    "/api/admin/roles",
    { preHandler: guards.requireAnyPermission(["role:read", "member:write"]) },
    async (request): Promise<PaginatedResult<RoleItem>> => {
      const tenantId = requireTenantId(request);
      const { code, page, pageSize } = request.query;
      return authService.listRoles(tenantId, {
        code,
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      });
    },
  );

  app.post<{ Body: CreateRoleRequest }>(
    "/api/admin/roles",
    {
      preHandler: guards.requirePermission("role:write"),
      config: {
        audit: {
          action: "role.create",
          saveRequest: true,
          saveResponse: true,
        },
      },
    },
    async (request, reply): Promise<{ role: RoleItem }> => {
      const tenantId = requireTenantId(request);
      const role = await authService.createRole(
        tenantId,
        request.body ?? ({} as CreateRoleRequest),
        canManagePlatformPermissions(request),
      );
      return reply.status(201).send({ role });
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateRoleRequest }>(
    "/api/admin/roles/:id",
    {
      preHandler: guards.requirePermission("role:write"),
      config: {
        audit: {
          action: "role.update",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ role: RoleItem }> => {
      const tenantId = requireTenantId(request);
      const role = await authService.updateRole(
        tenantId,
        request.params.id,
        request.body ?? ({} as UpdateRoleRequest),
        canManagePlatformPermissions(request),
      );
      return { role };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/admin/roles/:id",
    {
      preHandler: guards.requirePermission("role:write"),
      config: {
        audit: {
          action: "role.delete",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ ok: true }> => {
      const tenantId = requireTenantId(request);
      await authService.deleteRole(tenantId, request.params.id);
      return { ok: true };
    },
  );
}
