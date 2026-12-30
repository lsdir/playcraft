import { type AuthUser, type PermissionCode, isSystemAdmin } from "@pc/shared";
import type { FastifyRequest, preHandlerHookHandler } from "fastify";
import { AppError } from "../errors.ts";
import type { AuthService } from "./service.ts";
import { SESSION_COOKIE_NAME } from "./session.ts";

declare module "fastify" {
  interface FastifyRequest {
    authUser?: AuthUser;
    sessionId?: string;
    tenantId?: string | null;
  }
}

export function requireTenantId(request: FastifyRequest): string {
  const tenantId = request.tenantId ?? request.authUser?.tenantId ?? null;
  if (!tenantId) {
    throw new AppError(
      403,
      "NO_ACTIVE_TENANT",
      "当前账号未加入任何可用租户，请联系管理员分配",
    );
  }
  return tenantId;
}

export interface ConnectorAccessFilter {
  readonly userId: string;
  readonly roleIds: string[];
}

/**
 * Canonical connector-grant filter resolution across all routes.
 * System admins and users with `connector:write` can access all tenant connectors;
 * `connector:read` only bypasses grants when `allowConnectorRead` is true
 * (e.g. the admin connectors catalog page when `usableOnly !== "true"`).
 */
export function resolveConnectorAccessFilter(
  user: AuthUser | undefined,
  options: { readonly allowConnectorRead?: boolean } = {},
): ConnectorAccessFilter | undefined {
  if (!user) return undefined;
  const canReadAll =
    isSystemAdmin(user.username) ||
    user.permissions.includes("connector:write") ||
    (Boolean(options.allowConnectorRead) &&
      user.permissions.includes("connector:read"));
  if (canReadAll) return undefined;
  return {
    userId: user.id,
    roleIds: user.roles.map((r) => r.id),
  };
}

export interface AuthGuards {
  readonly requireAuth: preHandlerHookHandler;
  readonly requireActiveSession: preHandlerHookHandler;
  requirePermission(permission: PermissionCode): preHandlerHookHandler;
  requireAnyPermission(
    permissions: readonly PermissionCode[],
  ): preHandlerHookHandler;
}

export function createAuthGuards(authService: AuthService): AuthGuards {
  async function authenticateRequest(
    request: FastifyRequest,
  ): Promise<AuthUser> {
    const rawToken = request.cookies[SESSION_COOKIE_NAME];
    const resolved = await authService.resolveSession(rawToken);
    if (!resolved) {
      throw new AppError(401, "UNAUTHENTICATED", "请先登录");
    }

    request.authUser = resolved.user;
    request.sessionId = resolved.sessionId;
    request.tenantId = resolved.user.tenantId;
    return resolved.user;
  }

  const requireAuth: preHandlerHookHandler = async (
    request: FastifyRequest,
  ) => {
    await authenticateRequest(request);
  };

  const requireActiveSession: preHandlerHookHandler = async (
    request: FastifyRequest,
  ) => {
    const user = await authenticateRequest(request);
    if (user.resetPassword) {
      throw new AppError(403, "PASSWORD_CHANGE_REQUIRED", "请先修改初始密码");
    }
  };

  function requireAnyPermission(
    permissions: readonly PermissionCode[],
  ): preHandlerHookHandler {
    return async (request: FastifyRequest) => {
      const user = await authenticateRequest(request);

      if (user.resetPassword) {
        throw new AppError(403, "PASSWORD_CHANGE_REQUIRED", "请先修改初始密码");
      }

      if (isSystemAdmin(user.username)) {
        return;
      }

      const allowed = permissions.some((code) =>
        user.permissions.includes(code),
      );
      if (!allowed) {
        throw new AppError(403, "FORBIDDEN", "没有执行该操作的权限");
      }
    };
  }

  function requirePermission(
    permission: PermissionCode,
  ): preHandlerHookHandler {
    return requireAnyPermission([permission]);
  }

  return {
    requireAuth,
    requireActiveSession,
    requirePermission,
    requireAnyPermission,
  };
}
