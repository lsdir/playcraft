import type {
  AdminUserItem,
  AssignUserRolesRequest,
  CreateUserRequest,
  CreateUserResponse,
  PaginatedResult,
  ResetPasswordResponse,
  UpdateUserRequest,
  UserStatus,
} from "@af/shared";
import type { FastifyInstance } from "fastify";
import type { AuthGuards } from "../auth/guards.ts";
import type { AuthService } from "../auth/service.ts";
import { AppError } from "../errors.ts";

export interface UserRoutesOptions {
  readonly authService: AuthService;
  readonly guards: AuthGuards;
}

interface ListUsersQuerystring {
  username?: string;
  nickName?: string;
  status?: string;
  page?: string;
  pageSize?: string;
}

export function registerUserRoutes(
  app: FastifyInstance,
  options: UserRoutesOptions,
): void {
  const { authService, guards } = options;

  app.get<{ Querystring: ListUsersQuerystring }>(
    "/api/admin/users",
    { preHandler: guards.requirePermission("user:read") },
    async (request): Promise<PaginatedResult<AdminUserItem>> => {
      const { username, nickName, status, page, pageSize } = request.query;
      return authService.listUsers({
        username,
        nickName,
        status: status as UserStatus | undefined,
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      });
    },
  );

  app.post<{ Body: CreateUserRequest }>(
    "/api/admin/users",
    {
      preHandler: guards.requirePermission("user:write"),
      config: {
        audit: {
          action: "user.create",
          saveRequest: true,
          saveResponse: true,
          redactResponse: ["temporaryPassword"],
        },
      },
    },
    async (request, reply): Promise<CreateUserResponse> => {
      const result = await authService.createUser(
        request.body ?? ({} as CreateUserRequest),
      );
      return reply.status(201).send(result);
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateUserRequest }>(
    "/api/admin/users/:id",
    {
      preHandler: guards.requirePermission("user:write"),
      config: {
        audit: {
          action: "user.update",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ user: AdminUserItem }> => {
      if (!request.authUser) {
        throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      }
      const user = await authService.updateUser(
        request.authUser.id,
        request.params.id,
        request.body ?? ({} as UpdateUserRequest),
      );
      return { user };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/admin/users/:id/reset-password",
    {
      preHandler: guards.requirePermission("user:write"),
      config: {
        audit: {
          action: "user.reset_password",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<ResetPasswordResponse> => {
      return authService.resetUserPassword(request.params.id);
    },
  );

  app.put<{ Params: { id: string }; Body: AssignUserRolesRequest }>(
    "/api/admin/users/:id/roles",
    {
      preHandler: guards.requirePermission("user:write"),
      config: {
        audit: {
          action: "user.assign_roles",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ user: AdminUserItem }> => {
      const user = await authService.assignUserRoles(
        request.params.id,
        request.body ?? ({} as AssignUserRolesRequest),
      );
      return { user };
    },
  );
}
