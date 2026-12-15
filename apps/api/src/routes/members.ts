import type {
  AddTenantMemberRequest,
  AssignUserRolesRequest,
  PaginatedResult,
  TenantMemberItem,
  UserStatus,
} from "@af/shared";
import type { FastifyInstance } from "fastify";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import type { AuthService } from "../auth/service.ts";
import { AppError } from "../errors.ts";

export interface MemberRoutesOptions {
  readonly authService: AuthService;
  readonly guards: AuthGuards;
}

interface ListMembersQuerystring {
  username?: string;
  nickName?: string;
  status?: string;
  page?: string;
  pageSize?: string;
}

export function registerMemberRoutes(
  app: FastifyInstance,
  options: MemberRoutesOptions,
): void {
  const { authService, guards } = options;

  app.get<{ Querystring: ListMembersQuerystring }>(
    "/api/admin/members",
    { preHandler: guards.requirePermission("member:read") },
    async (request): Promise<PaginatedResult<TenantMemberItem>> => {
      const tenantId = requireTenantId(request);
      const { username, nickName, status, page, pageSize } = request.query;
      return authService.listMembers(tenantId, {
        username,
        nickName,
        status: status as UserStatus | undefined,
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      });
    },
  );

  app.post<{ Body: AddTenantMemberRequest }>(
    "/api/admin/members",
    {
      preHandler: guards.requirePermission("member:write"),
      config: {
        audit: {
          action: "member.add",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<{ member: TenantMemberItem }> => {
      const tenantId = requireTenantId(request);
      const member = await authService.addMember(
        tenantId,
        request.body ?? ({} as AddTenantMemberRequest),
      );
      return reply.status(201).send({ member });
    },
  );

  app.put<{ Params: { userId: string }; Body: AssignUserRolesRequest }>(
    "/api/admin/members/:userId/roles",
    {
      preHandler: guards.requirePermission("member:write"),
      config: {
        audit: {
          action: "member.assign_roles",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ member: TenantMemberItem }> => {
      const tenantId = requireTenantId(request);
      const member = await authService.assignMemberRoles(
        tenantId,
        request.params.userId,
        request.body ?? ({} as AssignUserRolesRequest),
      );
      return { member };
    },
  );

  app.delete<{ Params: { userId: string } }>(
    "/api/admin/members/:userId",
    {
      preHandler: guards.requirePermission("member:write"),
      config: {
        audit: {
          action: "member.remove",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ ok: true }> => {
      if (!request.authUser) {
        throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      }
      const tenantId = requireTenantId(request);
      await authService.removeMember(
        tenantId,
        request.authUser.id,
        request.params.userId,
      );
      return { ok: true };
    },
  );
}
