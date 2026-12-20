import type { OperationLogItem, PaginatedResult } from "@pc/shared";
import type { LightMyRequestResponse } from "fastify";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app.ts";
import {
  SYSTEM_ADMIN_DEFAULT_PASSWORD,
  bootstrapAuthData,
} from "../auth/bootstrap.ts";
import { InMemoryAuthRepository } from "../auth/in-memory-repository.ts";
import { AuthService } from "../auth/service.ts";
import { SESSION_COOKIE_NAME } from "../auth/session.ts";
import { InMemoryObjectStorage } from "../storage/object-storage.ts";
import { InMemoryOperationLogRepository } from "./in-memory-repository.ts";

function extractSessionCookie(response: LightMyRequestResponse): string {
  const match = response.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
  if (!match) {
    throw new Error(`Expected ${SESSION_COOKIE_NAME} cookie in response`);
  }
  return `${match.name}=${match.value}`;
}

async function createAuditTestServer() {
  const repo = new InMemoryAuthRepository();
  const storage = new InMemoryObjectStorage();
  const operationLogRepository = new InMemoryOperationLogRepository();
  await bootstrapAuthData(repo);
  const authService = new AuthService(repo, 7, storage);
  const app = buildApp({
    authService,
    operationLogRepository,
    logger: false,
  });
  return { app, operationLogRepository };
}

describe("operation logs declarative audit hooks and query endpoint", () => {
  it("records only annotated routes, redacts sensitive fields, and enforces operation_log:read RBAC", async () => {
    const { app } = await createAuditTestServer();

    try {
      // 1. Failed login -> logged with failure outcome, errorCode, redacted password, null userId.
      const failLogin = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        headers: { "user-agent": "vitest-agent/1.0" },
        payload: { username: "admin", password: "wrong-password" },
      });
      expect(failLogin.statusCode).toBe(401);

      // 2. Successful login -> logged with success outcome, populated userId, redacted password.
      const okLogin = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        headers: { "user-agent": "vitest-agent/1.0" },
        payload: {
          username: "admin",
          password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
        },
      });
      expect(okLogin.statusCode).toBe(200);
      const adminId = okLogin.json().user.id as string;
      const adminCookie = extractSessionCookie(okLogin);

      // 3. Change password -> logged without saving request/response body.
      const changePwd = await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: adminCookie },
        payload: {
          currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
          newPassword: "new-admin-password",
        },
      });
      expect(changePwd.statusCode).toBe(200);

      // 4. Create user -> logged with redacted temporaryPassword in responseBody.
      const createUserRes = await app.inject({
        method: "POST",
        url: "/api/admin/users",
        headers: { cookie: adminCookie },
        payload: { username: "auditee", nickName: "Auditee" },
      });
      expect(createUserRes.statusCode).toBe(201);
      const auditeeId = createUserRes.json().user.id as string;
      const auditeeTempPwd = createUserRes.json().temporaryPassword as string;

      // 5. Read endpoints (unannotated) must NOT generate operation logs.
      await app.inject({
        method: "GET",
        url: "/api/auth/me",
        headers: { cookie: adminCookie },
      });
      await app.inject({
        method: "GET",
        url: "/api/admin/users",
        headers: { cookie: adminCookie },
      });

      // 6. Query logs as admin -> exactly the 4 annotated operations.
      const allLogsRes = await app.inject({
        method: "GET",
        url: "/api/admin/operation-logs?page=1&pageSize=10",
        headers: { cookie: adminCookie },
      });
      expect(allLogsRes.statusCode).toBe(200);
      const allLogs = allLogsRes.json() as PaginatedResult<OperationLogItem>;
      expect(allLogs.total).toBe(4);
      expect(allLogs.items.map((item) => item.action)).toContain("auth.login");
      expect(allLogs.items.map((item) => item.action)).toContain("user.create");
      expect(allLogs.items.every((item) => item.method !== "GET")).toBe(true);

      const failedLoginLog = allLogs.items.find(
        (item) => item.action === "auth.login" && item.outcome === "failure",
      );
      expect(failedLoginLog).toMatchObject({
        userId: null,
        username: "admin",
        statusCode: 401,
        errorCode: "INVALID_CREDENTIALS",
        userAgent: "vitest-agent/1.0",
        requestBody: { username: "admin", password: "******" },
        responseBody: null,
      });

      const okLoginLog = allLogs.items.find(
        (item) => item.action === "auth.login" && item.outcome === "success",
      );
      expect(okLoginLog).toMatchObject({
        userId: adminId,
        username: "admin",
        statusCode: 200,
        errorCode: "",
        requestBody: { username: "admin", password: "******" },
        responseBody: null,
      });

      const changePwdLog = allLogs.items.find(
        (item) => item.action === "auth.change_password",
      );
      expect(changePwdLog?.requestBody).toBeNull();
      expect(changePwdLog?.responseBody).toBeNull();

      const createUserLog = allLogs.items.find(
        (item) => item.action === "user.create",
      );
      expect(createUserLog?.requestBody).toEqual({
        username: "auditee",
        nickName: "Auditee",
      });
      expect(
        (createUserLog?.responseBody as { temporaryPassword?: string })
          ?.temporaryPassword,
      ).toBe("******");

      // 7. Server-side filter by outcome=failure returns only the failed login.
      const failureOnlyRes = await app.inject({
        method: "GET",
        url: "/api/admin/operation-logs?outcome=failure",
        headers: { cookie: adminCookie },
      });
      expect(failureOnlyRes.statusCode).toBe(200);
      expect(failureOnlyRes.json().total).toBe(1);

      // 8. RBAC check: regular user without operation_log:read gets 403, then 200 after grant.
      const auditeeLogin = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "auditee", password: auditeeTempPwd },
      });
      const auditeeCookie = extractSessionCookie(auditeeLogin);
      await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: auditeeCookie },
        payload: {
          currentPassword: auditeeTempPwd,
          newPassword: "auditee-new-password",
        },
      });

      const denied = await app.inject({
        method: "GET",
        url: "/api/admin/operation-logs",
        headers: { cookie: auditeeCookie },
      });
      expect(denied.statusCode).toBe(403);

      const roleRes = await app.inject({
        method: "POST",
        url: "/api/admin/roles",
        headers: { cookie: adminCookie },
        payload: {
          code: "log_viewer",
          description: "Can inspect operation logs",
          permissions: ["operation_log:read"],
        },
      });
      const roleId = roleRes.json().role.id as string;

      await app.inject({
        method: "POST",
        url: "/api/admin/members",
        headers: { cookie: adminCookie },
        payload: { userId: auditeeId, roleIds: [roleId] },
      });

      const allowed = await app.inject({
        method: "GET",
        url: "/api/admin/operation-logs?action=role.create",
        headers: { cookie: auditeeCookie },
      });
      expect(allowed.statusCode).toBe(200);
      expect(allowed.json().total).toBe(1);
      expect(allowed.json().items[0].action).toBe("role.create");

      // 9. Unauthenticated logout with spoofed username in body must not record spoofed username.
      await app.inject({
        method: "POST",
        url: "/api/auth/logout",
        payload: { username: "admin" },
      });
      const logoutLogsRes = await app.inject({
        method: "GET",
        url: "/api/admin/operation-logs?action=auth.logout",
        headers: { cookie: adminCookie },
      });
      expect(logoutLogsRes.statusCode).toBe(200);
      expect(logoutLogsRes.json().items[0].username).toBe("");
    } finally {
      await app.close();
    }
  });
});
