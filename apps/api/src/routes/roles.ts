import type {
  CreateRoleRequest,
  PaginatedResult,
  PermissionDefinition,
  RoleItem,
  UpdateRoleRequest,
} from "@af/shared";
import type { FastifyInstance } from "fastify";
import type { AuthGuards } from "../auth/guards.ts";
import type { AuthService } from "../auth/service.ts";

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
    async (): Promise<{ permissions: PermissionDefinition[] }> => {
      const permissions = await authService.listPermissions();
      return { permissions };
    },
  );

  app.get<{ Querystring: ListRolesQuerystring }>(
    "/api/admin/roles",
    { preHandler: guards.requireAnyPermission(["role:read", "user:write"]) },
    async (request): Promise<PaginatedResult<RoleItem>> => {
      const { code, page, pageSize } = request.query;
      return authService.listRoles({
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
      const role = await authService.createRole(
        request.body ?? ({} as CreateRoleRequest),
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
      const role = await authService.updateRole(
        request.params.id,
        request.body ?? ({} as UpdateRoleRequest),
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
      await authService.deleteRole(request.params.id);
      return { ok: true };
    },
  );
}
