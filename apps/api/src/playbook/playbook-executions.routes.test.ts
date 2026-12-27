import {
  type PaginatedResult,
  type PlaybookDetail,
  type PlaybookExecutionDetail,
  type PlaybookExecutionItem,
  type PlaybookExecutionResult,
  SYSTEM_ADMIN_USERNAME,
} from "@pc/shared";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app.ts";
import {
  SYSTEM_ADMIN_DEFAULT_PASSWORD,
  bootstrapAuthData,
} from "../auth/bootstrap.ts";
import { InMemoryAuthRepository } from "../auth/in-memory-repository.ts";
import { AuthService } from "../auth/service.ts";
import { SESSION_COOKIE_NAME } from "../auth/session.ts";
import { InMemoryPlaybookExecutionRepository } from "./execution-repository.ts";
import { InMemoryPlaybookRepository } from "./in-memory-repository.ts";
import type { PlaybookRunner } from "./runner.ts";
import { PlaybookService } from "./service.ts";

function extractSessionCookie(
  setCookieHeader: string | string[] | undefined,
): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = list.find((item) => item.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) {
    throw new Error("Missing session cookie in response");
  }
  return found.split(";")[0] ?? "";
}

async function createTestServer(runnerResult: PlaybookExecutionResult) {
  const authRepo = new InMemoryAuthRepository();
  await bootstrapAuthData(authRepo);
  const authService = new AuthService(authRepo, 7);
  const playbookRepo = new InMemoryPlaybookRepository();

  const metaCache = new Map<
    string,
    { playbookCode: string; playbookName: string; versionNumber: number | null }
  >();
  const executionRepo = new InMemoryPlaybookExecutionRepository(
    (_tenantId, playbookId, _versionId) =>
      metaCache.get(playbookId) ?? {
        playbookCode: "",
        playbookName: "",
        versionNumber: null,
      },
  );

  const runner: PlaybookRunner = {
    capabilities: {
      mode: "http",
      isolationLevel: "container",
      supportsNetworkPolicy: true,
      supportsHardMemoryLimit: true,
    },
    async healthCheck() {
      return { ok: true, mode: "http", detail: "test" };
    },
    async run(request) {
      return { ...runnerResult, invocationId: request.invocationId };
    },
  };

  const playbookService = new PlaybookService(
    playbookRepo,
    undefined,
    runner,
    undefined,
    executionRepo,
  );

  const app = buildApp({
    authService,
    playbookService,
    playbookExecutionRepository: executionRepo,
    logger: false,
  });

  const loginRes = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: {
      username: SYSTEM_ADMIN_USERNAME,
      password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
    },
  });
  expect(loginRes.statusCode).toBe(200);
  const cookie = extractSessionCookie(loginRes.headers["set-cookie"]);

  const changePwdRes = await app.inject({
    method: "POST",
    url: "/api/auth/change-password",
    headers: { cookie },
    payload: {
      currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
      newPassword: "NewAdminPassword!123",
    },
  });
  expect(changePwdRes.statusCode).toBe(200);

  return { app, cookie, authRepo, executionRepo, metaCache };
}

async function createAndPublishPlaybook(
  app: ReturnType<typeof buildApp>,
  cookie: string,
  metaCache: Map<
    string,
    { playbookCode: string; playbookName: string; versionNumber: number | null }
  >,
): Promise<PlaybookDetail> {
  const createRes = await app.inject({
    method: "POST",
    url: "/api/playbooks",
    headers: { cookie },
    payload: {
      code: "health-check",
      name: "健康检查剧本",
      sop: "## 目标\n检查服务状态",
    },
  });
  expect(createRes.statusCode).toBe(201);
  const created = createRes.json<PlaybookDetail>();

  const updateRes = await app.inject({
    method: "PATCH",
    url: `/api/playbooks/${created.id}/draft`,
    headers: { cookie },
    payload: {
      draftCode:
        "export async function execute(input: any) { return { ok: true }; }",
      testCases: [],
    },
  });
  expect(updateRes.statusCode).toBe(200);

  const publishRes = await app.inject({
    method: "POST",
    url: `/api/playbooks/${created.id}/publish`,
    headers: { cookie },
    payload: { changelog: "initial" },
  });
  expect(publishRes.statusCode).toBe(200);
  const published = publishRes.json<PlaybookDetail>();

  metaCache.set(published.id, {
    playbookCode: published.code,
    playbookName: published.name,
    versionNumber: 1,
  });
  return published;
}

describe("playbook executions audit routes", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const { app } = await createTestServer({
      invocationId: "inv-1",
      ok: true,
      output: {},
      logs: [],
      durationMs: 10,
    });
    const listRes = await app.inject({
      method: "GET",
      url: "/api/playbook-executions",
    });
    expect(listRes.statusCode).toBe(401);

    const detailRes = await app.inject({
      method: "GET",
      url: "/api/playbook-executions/nonexistent",
    });
    expect(detailRes.statusCode).toBe(401);
  });

  it("rejects authenticated users without playbook_execution:read with 403", async () => {
    const { app, cookie } = await createTestServer({
      invocationId: "inv-2",
      ok: true,
      output: {},
      logs: [],
      durationMs: 10,
    });

    const roleRes = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      headers: { cookie },
      payload: {
        code: "pb_viewer",
        name: "Playbook Viewer",
        permissions: ["playbook:read"],
      },
    });
    expect(roleRes.statusCode).toBe(201);
    const roleId = roleRes.json<{ id: string }>().id;

    const userRes = await app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: { cookie },
      payload: {
        username: "no_exec_perm",
        nickName: "No Exec Perm",
        roleIds: [roleId],
      },
    });
    expect(userRes.statusCode).toBe(201);
    const { temporaryPassword } = userRes.json<{ temporaryPassword: string }>();

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        username: "no_exec_perm",
        password: temporaryPassword,
      },
    });
    expect(loginRes.statusCode).toBe(200);
    const userCookie = extractSessionCookie(loginRes.headers["set-cookie"]);

    await app.inject({
      method: "POST",
      url: "/api/auth/change-password",
      headers: { cookie: userCookie },
      payload: {
        currentPassword: temporaryPassword,
        newPassword: "NewStrongPassword!123",
      },
    });

    const listRes = await app.inject({
      method: "GET",
      url: "/api/playbook-executions",
      headers: { cookie: userCookie },
    });
    expect(listRes.statusCode).toBe(403);
  });

  it("records published runs with redacted payloads and executor info, skips draft runs", async () => {
    const { app, cookie, metaCache } = await createTestServer({
      invocationId: "inv-3",
      ok: true,
      output: { status: "ok", token: "should-be-redacted" },
      logs: [
        {
          timestamp: new Date().toISOString(),
          level: "info",
          message: "调用连接器 health-api 成功（200，18ms）",
          data: { status: 200, authorization: "Bearer secret" },
        },
      ],
      durationMs: 42,
      executor: { hostname: "runtime-pod-1", ip: "10.0.0.12" },
    });

    const pb = await createAndPublishPlaybook(app, cookie, metaCache);

    // Draft run should NOT be recorded
    const draftRunRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/invoke`,
      headers: { cookie },
      payload: {
        useDraft: true,
        input: { target: "draft-check" },
      },
    });
    expect(draftRunRes.statusCode).toBe(200);

    // Published run SHOULD be recorded
    const pubRunRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/invoke`,
      headers: { cookie, "x-trace-id": "trace-abc-123" },
      payload: {
        input: { target: "prod", apiKey: "secret-api-key" },
      },
    });
    expect(pubRunRes.statusCode).toBe(200);
    expect(pubRunRes.headers["x-trace-id"]).toBe("trace-abc-123");

    const listRes = await app.inject({
      method: "GET",
      url: `/api/playbook-executions?playbookId=${pb.id}&traceId=trace-abc-123`,
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const list = listRes.json<PaginatedResult<PlaybookExecutionItem>>();
    expect(list.total).toBe(1);
    const item = list.items[0];
    expect(item?.status).toBe("succeeded");
    expect(item?.traceId).toBe("trace-abc-123");
    expect(item?.parentExecutionId).toBeNull();
    expect(item?.source).toBe("test_run");
    expect(item?.executor).toEqual({
      hostname: "runtime-pod-1",
      ip: "10.0.0.12",
    });

    const detailRes = await app.inject({
      method: "GET",
      url: `/api/playbook-executions/${item?.id}`,
      headers: { cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = detailRes.json<PlaybookExecutionDetail>();
    expect(detail.input).toEqual({ target: "prod", apiKey: "******" });
    expect(detail.output).toEqual({ status: "ok", token: "******" });
    expect(detail.logs[0]?.data).toEqual({
      status: 200,
      authorization: "******",
    });
  });

  it("records failed executions with errorCode TIMEOUT and returns 404 for unknown id", async () => {
    const { app, cookie, metaCache } = await createTestServer({
      invocationId: "inv-4",
      ok: false,
      output: null,
      logs: [],
      durationMs: 30000,
      error: { code: "TIMEOUT", message: "执行超时（30000ms）" },
      executor: { hostname: "runtime-pod-2" },
    });

    const pb = await createAndPublishPlaybook(app, cookie, metaCache);
    const invokeRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/invoke`,
      headers: { cookie },
      payload: { input: {} },
    });
    expect(typeof invokeRes.headers["x-trace-id"]).toBe("string");

    const listRes = await app.inject({
      method: "GET",
      url: "/api/playbook-executions?status=failed",
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const list = listRes.json<PaginatedResult<PlaybookExecutionItem>>();
    expect(list.total).toBe(1);
    expect(list.items[0]?.status).toBe("failed");
    expect(list.items[0]?.errorCode).toBe("TIMEOUT");
    expect(list.items[0]?.executor).toEqual({ hostname: "runtime-pod-2" });

    const missingRes = await app.inject({
      method: "GET",
      url: "/api/playbook-executions/00000000-0000-0000-0000-000000000000",
      headers: { cookie },
    });
    expect(missingRes.statusCode).toBe(404);
  });
});
