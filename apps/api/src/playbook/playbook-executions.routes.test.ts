import {
  type PaginatedResult,
  type PlaybookDetail,
  type PlaybookExecutionDetail,
  type PlaybookExecutionItem,
  type PlaybookExecutionResult,
  type PlaybookInvocationAccepted,
  SYSTEM_ADMIN_USERNAME,
  isPlaybookExecutionTerminal,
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
import { InMemoryPlaybookRunner } from "./in-memory-runner.ts";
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

async function pollExecutionUntilTerminal(
  app: ReturnType<typeof buildApp>,
  cookie: string,
  playbookId: string,
  executionId: string,
  maxAttempts = 50,
): Promise<PlaybookExecutionDetail> {
  for (let i = 0; i < maxAttempts; i++) {
    const res = await app.inject({
      method: "GET",
      url: `/api/playbooks/${playbookId}/executions/${executionId}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const detail = res.json<PlaybookExecutionDetail>();
    if (isPlaybookExecutionTerminal(detail.status)) {
      return detail;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Execution ${executionId} did not reach terminal state`);
}

async function createTestServer(
  executeOrResult:
    | PlaybookExecutionResult
    | ((
        req: { invocationId: string },
        signal: AbortSignal,
      ) => Promise<PlaybookExecutionResult>),
  options?: { maxConcurrency?: number },
) {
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

  const runner = new InMemoryPlaybookRunner({
    maxConcurrency: options?.maxConcurrency ?? 20,
    executor:
      typeof executeOrResult === "function"
        ? { hostname: "runtime-test-node" }
        : (executeOrResult.executor ?? { hostname: "runtime-test-node" }),
    async execute(request, signal) {
      if (typeof executeOrResult === "function") {
        return executeOrResult(request, signal);
      }
      return { ...executeOrResult, invocationId: request.invocationId };
    },
  });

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

  return { app, cookie, authRepo, executionRepo, metaCache, runner };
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
      requirements: "## 目标\n检查服务状态",
      develop: {
        code: "export async function execute(input: any) { return { ok: true }; }",
      },
      testCases: [],
    },
  });
  expect(updateRes.statusCode).toBe(200);

  for (const stage of ["requirements", "design", "develop"] as const) {
    const confirmRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/stages/${stage}/confirm`,
      headers: { cookie },
    });
    expect(confirmRes.statusCode).toBe(200);
  }
  const testRes = await app.inject({
    method: "POST",
    url: `/api/playbooks/${created.id}/test`,
    headers: { cookie },
    payload: {},
  });
  expect(testRes.statusCode).toBe(200);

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

describe("playbook async invocation & executions audit routes", () => {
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

  it("enforces playbook_execution:read on audit list while allowing playbook:read to poll own playbook execution", async () => {
    const { app, cookie, metaCache } = await createTestServer({
      invocationId: "inv-2",
      ok: true,
      output: { ok: true },
      logs: [],
      durationMs: 10,
    });
    const pb = await createAndPublishPlaybook(app, cookie, metaCache);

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
    const roleId = roleRes.json<{ role: { id: string } }>().role.id;

    const userRes = await app.inject({
      method: "POST",
      url: "/api/admin/users",
      headers: { cookie },
      payload: {
        username: "no_exec_perm",
        nickName: "No Exec Perm",
      },
    });
    expect(userRes.statusCode).toBe(201);
    const { user: createdUser, temporaryPassword } = userRes.json<{
      user: { id: string };
      temporaryPassword: string;
    }>();

    const memberRes = await app.inject({
      method: "POST",
      url: "/api/admin/members",
      headers: { cookie },
      payload: {
        userId: createdUser.id,
        roleIds: [roleId],
      },
    });
    expect(memberRes.statusCode).toBe(201);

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

    // Global executions audit list requires playbook_execution:read
    const listRes = await app.inject({
      method: "GET",
      url: "/api/playbook-executions",
      headers: { cookie: userCookie },
    });
    expect(listRes.statusCode).toBe(403);

    // Submitting and polling own execution via playbook-scoped endpoint works with playbook:read
    const invokeRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/invoke`,
      headers: { cookie: userCookie },
      payload: { input: {} },
    });
    expect(invokeRes.statusCode).toBe(202);
    const accepted = invokeRes.json<PlaybookInvocationAccepted>();
    const polled = await pollExecutionUntilTerminal(
      app,
      userCookie,
      pb.id,
      accepted.executionId,
    );
    expect(polled.status).toBe("succeeded");

    // Another user's execution cannot be read or cancelled by a playbook:read-only user
    const adminInvokeRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/invoke`,
      headers: { cookie },
      payload: { input: {} },
    });
    expect(adminInvokeRes.statusCode).toBe(202);
    const adminExec = adminInvokeRes.json<PlaybookInvocationAccepted>();
    const crossReadRes = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pb.id}/executions/${adminExec.executionId}`,
      headers: { cookie: userCookie },
    });
    expect(crossReadRes.statusCode).toBe(403);

    const crossCancelRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/executions/${adminExec.executionId}/cancel`,
      headers: { cookie: userCookie },
    });
    expect(crossCancelRes.statusCode).toBe(403);

    // Global cancel route requires playbook:write
    const globalCancelRes = await app.inject({
      method: "POST",
      url: `/api/playbook-executions/${adminExec.executionId}/cancel`,
      headers: { cookie: userCookie },
    });
    expect(globalCancelRes.statusCode).toBe(403);
  });

  it("submits async 202 runs for published and draft playbooks, redacts payloads, and records startedAt/executor", async () => {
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

    // Draft run is now accepted asynchronously (202) and pollable
    const draftRunRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/invoke`,
      headers: { cookie },
      payload: {
        useDraft: true,
        input: { target: "draft-check" },
      },
    });
    expect(draftRunRes.statusCode).toBe(202);
    const draftAccepted = draftRunRes.json<PlaybookInvocationAccepted>();
    const draftDetail = await pollExecutionUntilTerminal(
      app,
      cookie,
      pb.id,
      draftAccepted.executionId,
    );
    expect(draftDetail.status).toBe("succeeded");
    expect(draftDetail.versionId).toBeNull();

    // Published run returns 202 with x-trace-id and settles asynchronously
    const pubRunRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/invoke`,
      headers: { cookie, "x-trace-id": "trace-abc-123" },
      payload: {
        input: { target: "prod", apiKey: "secret-api-key" },
      },
    });
    expect(pubRunRes.statusCode).toBe(202);
    expect(pubRunRes.headers["x-trace-id"]).toBe("trace-abc-123");
    const pubAccepted = pubRunRes.json<PlaybookInvocationAccepted>();
    expect(pubAccepted.status).toBe("pending");

    const polled = await pollExecutionUntilTerminal(
      app,
      cookie,
      pb.id,
      pubAccepted.executionId,
    );
    expect(polled.status).toBe("succeeded");
    expect(polled.startedAt).not.toBeNull();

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
    expect(invokeRes.statusCode).toBe(202);
    expect(typeof invokeRes.headers["x-trace-id"]).toBe("string");
    const accepted = invokeRes.json<PlaybookInvocationAccepted>();
    await pollExecutionUntilTerminal(app, cookie, pb.id, accepted.executionId);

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

  it("supports cancelling both pending (queued) and running (cancelling -> cancelled) executions", async () => {
    let releaseFirstTask: (() => void) | undefined;
    let firstTaskStarted: (() => void) | undefined;
    const firstStartedPromise = new Promise<void>((r) => {
      firstTaskStarted = r;
    });

    const { app, cookie, metaCache } = await createTestServer(
      async (req, signal) => {
        firstTaskStarted?.();
        firstTaskStarted = undefined;
        return new Promise<PlaybookExecutionResult>((resolve) => {
          const onAbort = () => {
            // Simulate short cleanup before runtime emits finished(ABORTED)
            setTimeout(() => {
              resolve({
                invocationId: req.invocationId,
                ok: false,
                output: null,
                logs: [],
                durationMs: 20,
                error: { code: "ABORTED", message: "执行已取消" },
              });
            }, 30);
          };
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener("abort", onAbort, { once: true });
          releaseFirstTask = () => {
            signal.removeEventListener("abort", onAbort);
            resolve({
              invocationId: req.invocationId,
              ok: true,
              output: { ok: true },
              logs: [],
              durationMs: 20,
            });
          };
        });
      },
      { maxConcurrency: 1 },
    );

    const pb = await createAndPublishPlaybook(app, cookie, metaCache);

    // Task 1 occupies the single runtime slot (running)
    const res1 = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/invoke`,
      headers: { cookie },
      payload: { input: { n: 1 } },
    });
    expect(res1.statusCode).toBe(202);
    const exec1 = res1.json<PlaybookInvocationAccepted>();
    await firstStartedPromise;

    // Task 2 stays pending because maxConcurrency = 1 is saturated
    const res2 = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/invoke`,
      headers: { cookie },
      payload: { input: { n: 2 } },
    });
    expect(res2.statusCode).toBe(202);
    const exec2 = res2.json<PlaybookInvocationAccepted>();

    // Cancelling pending Task 2 immediately removes it from queue -> cancelled
    const cancel2Res = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/executions/${exec2.executionId}/cancel`,
      headers: { cookie },
    });
    expect(cancel2Res.statusCode).toBe(200);
    expect(cancel2Res.json<PlaybookExecutionDetail>().status).toBe("cancelled");

    // Cancelling running Task 1 enters `cancelling`, then settles to `cancelled`
    const cancel1Res = await app.inject({
      method: "POST",
      url: `/api/playbook-executions/${exec1.executionId}/cancel`,
      headers: { cookie },
    });
    expect(cancel1Res.statusCode).toBe(200);
    const afterCancel1 = cancel1Res.json<PlaybookExecutionDetail>();
    expect(["cancelling", "cancelled"]).toContain(afterCancel1.status);

    const final1 = await pollExecutionUntilTerminal(
      app,
      cookie,
      pb.id,
      exec1.executionId,
    );
    expect(final1.status).toBe("cancelled");
    expect(final1.errorCode).toBe("ABORTED");
    releaseFirstTask?.();
  });
});
