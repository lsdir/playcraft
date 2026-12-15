import type {
  AuthResponse,
  ChangePasswordRequest,
  LoginRequest,
  SwitchTenantRequest,
  UpdateProfileRequest,
} from "@af/shared";
import type { FastifyInstance } from "fastify";
import type { AuthGuards } from "../auth/guards.ts";
import type { LoginRateLimiter } from "../auth/rate-limit.ts";
import type { AuthService } from "../auth/service.ts";
import {
  SESSION_COOKIE_NAME,
  buildClearCookieOptions,
  buildSessionCookieOptions,
} from "../auth/session.ts";
import { AppError } from "../errors.ts";

export interface AuthRoutesOptions {
  readonly authService: AuthService;
  readonly guards: AuthGuards;
  readonly isProduction: boolean;
  readonly loginRateLimiter?: LoginRateLimiter;
}

export function registerAuthRoutes(
  app: FastifyInstance,
  options: AuthRoutesOptions,
): void {
  const { authService, guards, isProduction, loginRateLimiter } = options;

  app.post<{ Body: LoginRequest }>(
    "/api/auth/login",
    {
      config: {
        audit: {
          action: "auth.login",
          saveRequest: true,
          saveResponse: false,
          redactRequest: ["password"],
        },
      },
    },
    async (request, reply): Promise<AuthResponse> => {
      const body = request.body ?? ({} as LoginRequest);
      const clientIp = request.ip || "unknown";
      const username = typeof body.username === "string" ? body.username : "";

      if (loginRateLimiter) {
        const decision = await loginRateLimiter.consume(clientIp, username);
        if (!decision.allowed) {
          reply.header("Retry-After", String(decision.retryAfterSeconds));
          throw new AppError(
            429,
            "RATE_LIMITED",
            "登录尝试过于频繁，请稍后再试",
          );
        }
      }

      const result = await authService.login(body);
      request.authUser = result.user;
      request.tenantId = result.user.tenantId;
      if (loginRateLimiter) {
        await loginRateLimiter.recordSuccess(clientIp, username);
      }
      reply.setCookie(
        SESSION_COOKIE_NAME,
        result.sessionToken,
        buildSessionCookieOptions(result.expiresAt, isProduction),
      );
      return { user: result.user };
    },
  );

  app.post(
    "/api/auth/logout",
    {
      config: {
        audit: {
          action: "auth.logout",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<{ ok: true }> => {
      const rawToken = request.cookies[SESSION_COOKIE_NAME];
      const resolved = await authService.resolveSession(rawToken);
      if (resolved) {
        request.authUser = resolved.user;
        request.tenantId = resolved.user.tenantId;
        await authService.logout(resolved.sessionId);
      }
      reply.setCookie(
        SESSION_COOKIE_NAME,
        "",
        buildClearCookieOptions(isProduction),
      );
      return { ok: true };
    },
  );

  app.get(
    "/api/auth/me",
    { preHandler: guards.requireAuth },
    async (request): Promise<AuthResponse> => {
      if (!request.authUser) {
        throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      }
      return { user: request.authUser };
    },
  );

  app.patch<{ Body: UpdateProfileRequest }>(
    "/api/auth/me",
    {
      preHandler: guards.requireActiveSession,
      config: {
        audit: {
          action: "profile.update",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<AuthResponse> => {
      if (!request.authUser) {
        throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      }
      const user = await authService.updateProfile(
        request.authUser.id,
        request.tenantId ?? null,
        request.body ?? ({} as UpdateProfileRequest),
      );
      return { user };
    },
  );

  app.post(
    "/api/auth/me/avatar",
    {
      preHandler: guards.requireActiveSession,
      config: {
        audit: {
          action: "profile.upload_avatar",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<AuthResponse> => {
      if (!request.authUser) {
        throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      }
      const file = await request.file();
      if (!file) {
        throw new AppError(400, "MISSING_FILE", "请选择要上传的头像图片");
      }
      const buffer = await file.toBuffer();
      const user = await authService.uploadAvatar(
        request.authUser.id,
        request.tenantId ?? null,
        buffer,
      );
      return { user };
    },
  );

  app.get<{ Params: { userId: string; filename: string } }>(
    "/api/files/avatars/:userId/:filename",
    { preHandler: guards.requireAuth },
    async (request, reply) => {
      const object = await authService.getAvatarObject(
        request.params.userId,
        request.params.filename,
      );
      return reply
        .header("Content-Type", object.contentType)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "private, max-age=86400")
        .send(object.body);
    },
  );

  app.post<{ Body: ChangePasswordRequest }>(
    "/api/auth/change-password",
    {
      preHandler: guards.requireAuth,
      config: {
        audit: {
          action: "auth.change_password",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<AuthResponse> => {
      if (!request.authUser || !request.sessionId) {
        throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      }
      const user = await authService.changePassword(
        request.authUser.id,
        request.sessionId,
        request.tenantId ?? null,
        request.body ?? ({} as ChangePasswordRequest),
      );
      return { user };
    },
  );

  app.post<{ Body: SwitchTenantRequest }>(
    "/api/auth/switch-tenant",
    {
      preHandler: guards.requireActiveSession,
      config: {
        audit: {
          action: "auth.switch_tenant",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<AuthResponse> => {
      if (!request.authUser || !request.sessionId) {
        throw new AppError(401, "UNAUTHENTICATED", "请先登录");
      }
      const user = await authService.switchTenant(
        request.authUser.id,
        request.sessionId,
        request.body?.tenantId ?? "",
      );
      request.authUser = user;
      request.tenantId = user.tenantId;
      return { user };
    },
  );
}
