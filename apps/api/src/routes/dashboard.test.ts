import {
  type DashboardExecutionMetrics,
  type PermissionCode,
  SYSTEM_ADMIN_USERNAME,
} from "@pc/shared";
import { describe, expect, it, vi } from "vitest";
import { buildApp } from "../app.ts";
import {
  SYSTEM_ADMIN_DEFAULT_PASSWORD,
  bootstrapAuthData,
} from "../auth/bootstrap.ts";
import { InMemoryAuthRepository } from "../auth/in-memory-repository.ts";
import { AuthService } from "../auth/service.ts";
import { SESSION_COOKIE_NAME } from "../auth/session.ts";
import type { DashboardRepository } from "../dashboard/repository.ts";

function extractSessionCookie(header: string | string[] | undefined): string {
  const list = Array.isArray(header) ? header : header ? [header] : [];
  const found = list.find((item) => item.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) throw new Error("Missing session cookie");
  return found.split(";")[0] ?? "";
}

function createStubDashboardRepository(): DashboardRepository {
  return {
    getExecutionMetrics: vi.fn(
      async (): Promise<DashboardExecutionMetrics> => ({
        total: 12,
        previousTotal: 10,
        succeeded: 10,
        failed: 2,
        cancelled: 0,
        active: 1,
        successRate: 83.3,
        previousSuccessRate: 90,
        avgDurationMs: 420,
        trend: [],
        sources: [
          { source: "api", count: 8 },
          { source: "test_run", count: 4 },
          { source: "schedule", count: 0 },
        ],
        recentFailures: [],
      }),
    ),
    getPlaybookMetrics: vi.fn(async () => ({
      total: 5,
      published: 3,
      draft: 2,
      disabled: 0,
      recentUpdated: [],
    })),
    getConnectorMetrics: vi.fn(async () => ({
      total: 4,
      enabled: 3,
      draft: 1,
      disabled: 0,
    })),
    getModelMetrics: vi.fn(async () => ({
      providerCount: 2,
      enabledProviderCount: 2,
      modelCount: 6,
    })),
  };
}

async function createTestServer() {
  const authRepo = new InMemoryAuthRepository();
  await bootstrapAuthData(authRepo);
  const authService = new AuthService(authRepo, 7);
  const dashboardRepository = createStubDashboardRepository();

  const app = buildApp({ authService, dashboardRepository, logger: false });

  const loginRes = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: {
      username: SYSTEM_ADMIN_USERNAME,
      password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
    },
  });
  expect(loginRes.statusCode).toBe(200);
  const adminCookie = extractSessionCookie(loginRes.headers["set-cookie"]);

  const changePwdRes = await app.inject({
    method: "POST",
    url: "/api/auth/change-password",
    headers: { cookie: adminCookie },
    payload: {
      currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
      newPassword: "NewAdminPassword!123",
    },
  });
  expect(changePwdRes.statusCode).toBe(200);

  return { app, adminCookie, dashboardRepository };
}

async function loginAsCustomRole(
  app: Awaited<ReturnType<typeof createTestServer>>["app"],
  adminCookie: string,
  username: string,
  permissions: PermissionCode[],
): Promise<string> {
  const roleRes = await app.inject({
    method: "POST",
    url: "/api/admin/roles",
    headers: { cookie: adminCookie },
    payload: {
      code: `role_${username}`,
      description: "",
      permissions,
    },
  });
  expect(roleRes.statusCode).toBe(201);
  const roleId = roleRes.json().role.id as string;

  const userRes = await app.inject({
    method: "POST",
    url: "/api/admin/users",
    headers: { cookie: adminCookie },
    payload: {
      username,
      nickName: username,
    },
  });
  expect(userRes.statusCode).toBe(201);
  const { user, temporaryPassword } = userRes.json() as {
    user: { id: string };
    temporaryPassword: string;
  };

  const assignRes = await app.inject({
    method: "POST",
    url: "/api/admin/members",
    headers: { cookie: adminCookie },
    payload: {
      userId: user.id,
      roleIds: [roleId],
    },
  });
  expect(assignRes.statusCode).toBe(201);

  const loginRes = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: {
      username,
      password: temporaryPassword,
    },
  });
  expect(loginRes.statusCode).toBe(200);
  const cookie = extractSessionCookie(loginRes.headers["set-cookie"]);

  const changePwdRes = await app.inject({
    method: "POST",
    url: "/api/auth/change-password",
    headers: { cookie },
    payload: {
      currentPassword: temporaryPassword,
      newPassword: "UserPassword!123",
    },
  });
  expect(changePwdRes.statusCode).toBe(200);
  return cookie;
}

describe("GET /api/dashboard/overview", () => {
  it("returns only sections allowed by user permissions", async () => {
    const { app, adminCookie, dashboardRepository } = await createTestServer();
    const viewerCookie = await loginAsCustomRole(app, adminCookie, "viewer", [
      "playbook:read",
      "connector:read",
    ]);

    const res = await app.inject({
      method: "GET",
      url: "/api/dashboard/overview?range=30d",
      headers: { cookie: viewerCookie },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.range).toBe("30d");
    expect(body.playbooks?.published).toBe(3);
    expect(body.connectors?.enabled).toBe(3);
    expect(body.executions).toBeNull();
    expect(body.models).toBeNull();
    expect(dashboardRepository.getExecutionMetrics).not.toHaveBeenCalled();
    expect(dashboardRepository.getModelMetrics).not.toHaveBeenCalled();
    await app.close();
  });

  it("rejects invalid range values", async () => {
    const { app, adminCookie } = await createTestServer();

    const res = await app.inject({
      method: "GET",
      url: "/api/dashboard/overview?range=90d",
      headers: { cookie: adminCookie },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("INVALID_DASHBOARD_RANGE");
    await app.close();
  });

  it("returns all sections for system admin with default 7d range", async () => {
    const { app, adminCookie } = await createTestServer();

    const res = await app.inject({
      method: "GET",
      url: "/api/dashboard/overview",
      headers: { cookie: adminCookie },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.range).toBe("7d");
    expect(body.executions?.total).toBe(12);
    expect(body.playbooks?.total).toBe(5);
    expect(body.connectors?.total).toBe(4);
    expect(body.models?.modelCount).toBe(6);
    await app.close();
  });
});
