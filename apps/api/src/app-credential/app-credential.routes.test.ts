import {
  type AppCredentialItem,
  type AppCredentialLogItem,
  type CreateAppCredentialResponse,
  type ExternalInvokePlaybookResponse,
  type PaginatedResult,
  type PlaybookAppCredentialGrantItem,
  type PlaybookDetail,
  type PlaybookExecutionItem,
  type PlaybookExecutionResult,
  SYSTEM_ADMIN_USERNAME,
  type TenantStatus,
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
import { InMemoryOperationLogRepository } from "../operation-log/in-memory-repository.ts";
import { InMemoryPlaybookExecutionRepository } from "../playbook/execution-repository.ts";
import { InMemoryPlaybookRepository } from "../playbook/in-memory-repository.ts";
import type { PlaybookRunner } from "../playbook/runner.ts";
import { PlaybookService } from "../playbook/service.ts";
import { InMemoryAppCredentialRepository } from "./in-memory-repository.ts";
import {
  APP_CREDENTIAL_KEY_PREFIX,
  extractBearerApiKey,
  generateAppCredentialKey,
  hashAppCredentialKey,
} from "./key.ts";
import { InMemoryAppCredentialRateLimiter } from "./rate-limit.ts";
import { AppCredentialService } from "./service.ts";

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

async function createTestServer(options?: {
  now?: () => number;
  runner?: PlaybookRunner;
}) {
  const authRepo = new InMemoryAuthRepository();
  await bootstrapAuthData(authRepo);
  const authService = new AuthService(authRepo, 7);
  const operationLogRepo = new InMemoryOperationLogRepository();
  const playbookRepo = new InMemoryPlaybookRepository();

  const playbookMeta = new Map<
    string,
    {
      tenantId: string;
      id: string;
      code: string;
      name: string;
      status: "draft" | "published" | "disabled";
    }
  >();
  let tenantStatusOverride: TenantStatus = "active";

  const executionRepo = new InMemoryPlaybookExecutionRepository(
    (_tenantId, playbookId) => {
      const meta = playbookMeta.get(playbookId);
      return {
        playbookCode: meta?.code ?? "",
        playbookName: meta?.name ?? "",
        versionNumber: 1,
      };
    },
  );

  const runner: PlaybookRunner = options?.runner ?? {
    capabilities: {
      mode: "http",
      isolationLevel: "container",
      supportsNetworkPolicy: true,
      supportsHardMemoryLimit: true,
    },
    async healthCheck() {
      return { ok: true, mode: "http", detail: "test" };
    },
    async run(request): Promise<PlaybookExecutionResult> {
      return {
        invocationId: request.invocationId,
        ok: true,
        output: { echoed: request.input },
        logs: [
          {
            timestamp: new Date().toISOString(),
            level: "info",
            message: "internal-secret-log",
            data: { token: "raw-upstream-token" },
          },
        ],
        executor: { hostname: "internal-worker-01", ip: "10.0.0.5" },
        durationMs: 12,
      };
    },
  };

  const playbookService = new PlaybookService(
    playbookRepo,
    undefined,
    runner,
    undefined,
    executionRepo,
  );

  const credRepo = new InMemoryAppCredentialRepository({
    resolvePlaybook(tenantId, playbookId) {
      const meta = playbookMeta.get(playbookId);
      if (!meta || meta.tenantId !== tenantId) return null;
      return {
        id: meta.id,
        code: meta.code,
        name: meta.name,
        status: meta.status,
      };
    },
    resolveTenantStatus() {
      return tenantStatusOverride;
    },
  });

  const rateLimiter = new InMemoryAppCredentialRateLimiter(options?.now);
  const appCredentialService = new AppCredentialService(credRepo, {
    rateLimiter,
  });

  const app = buildApp({
    authService,
    operationLogRepository: operationLogRepo,
    playbookService,
    playbookExecutionRepository: executionRepo,
    appCredentialService,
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
      newPassword: "new-password-123",
    },
  });
  expect(changePwdRes.statusCode).toBe(200);

  const meRes = await app.inject({
    method: "GET",
    url: "/api/auth/me",
    headers: { cookie },
  });
  const tenantId = (meRes.json() as { user: { tenantId: string } }).user
    .tenantId;

  const createPublishedPlaybook = async (code: string, name: string) => {
    const createRes = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie },
      payload: { code, name, sop: "Echo input" },
    });
    expect(createRes.statusCode).toBe(201);
    const pb = createRes.json() as PlaybookDetail;

    const draftRes = await app.inject({
      method: "PATCH",
      url: `/api/playbooks/${pb.id}/draft`,
      headers: { cookie },
      payload: {
        draftCode:
          "export async function execute(input: Record<string, unknown>) { return { echoed: input }; }",
        testCases: [],
      },
    });
    expect(draftRes.statusCode).toBe(200);

    const publishRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/publish`,
      headers: { cookie },
      payload: { changelog: "v1" },
    });
    expect(publishRes.statusCode).toBe(200);
    const published = publishRes.json() as PlaybookDetail;
    playbookMeta.set(pb.id, {
      tenantId,
      id: pb.id,
      code,
      name,
      status: "published",
    });
    return published;
  };

  return {
    app,
    cookie,
    tenantId,
    operationLogRepo,
    playbookMeta,
    appCredentialService,
    createPublishedPlaybook,
    setTenantStatus(status: TenantStatus) {
      tenantStatusOverride = status;
    },
  };
}

describe("app-credential key helpers", () => {
  it("generates prefixed random keys with matching sha256 hashes and extracts strict Bearer headers", () => {
    const first = generateAppCredentialKey();
    const second = generateAppCredentialKey();
    expect(first.secretKey.startsWith(APP_CREDENTIAL_KEY_PREFIX)).toBe(true);
    expect(first.secretKey).not.toBe(second.secretKey);
    expect(hashAppCredentialKey(first.secretKey)).toBe(first.keyHash);
    expect(first.keyHash).toHaveLength(64);

    expect(extractBearerApiKey(`Bearer ${first.secretKey}`)).toBe(
      first.secretKey,
    );
    expect(extractBearerApiKey(first.secretKey)).toBeNull();
    expect(extractBearerApiKey("Bearer invalid-token")).toBeNull();
    expect(extractBearerApiKey(undefined)).toBeNull();
  });
});

describe("app-credential console routes & external invoke", () => {
  it("enforces authentication on console routes and supports full CRUD without logging secretKey", async () => {
    const { app, cookie, tenantId, operationLogRepo, createPublishedPlaybook } =
      await createTestServer();

    const unauth = await app.inject({
      method: "GET",
      url: "/api/app-credentials",
    });
    expect(unauth.statusCode).toBe(401);

    const pb = await createPublishedPlaybook("echo-order", "查询订单");

    const createRes = await app.inject({
      method: "POST",
      url: "/api/app-credentials",
      headers: { cookie },
      payload: {
        name: "客服 Agent",
        description: "线上客服自动查询订单",
        rpsLimit: 20,
        playbookIds: [pb.id],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json() as CreateAppCredentialResponse;
    expect(created.secretKey.startsWith(APP_CREDENTIAL_KEY_PREFIX)).toBe(true);
    expect(created.credential.name).toBe("客服 Agent");
    expect(created.credential.rpsLimit).toBe(20);
    expect(created.credential.playbooks).toHaveLength(1);
    expect(created.credential.playbooks[0]?.id).toBe(pb.id);

    // Ensure secretKey was NOT persisted to operation_logs
    const opLogs = await operationLogRepo.list({
      tenantId,
      action: "app_credential.create",
      page: 1,
      pageSize: 10,
    });
    expect(opLogs.items).toHaveLength(1);
    expect(opLogs.items[0]?.responseBody).toBeNull();
    expect(JSON.stringify(opLogs.items[0])).not.toContain(created.secretKey);

    // Duplicate name rejected with 409
    const dupRes = await app.inject({
      method: "POST",
      url: "/api/app-credentials",
      headers: { cookie },
      payload: { name: "客服 Agent" },
    });
    expect(dupRes.statusCode).toBe(409);

    // List & filter
    const listRes = await app.inject({
      method: "GET",
      url: "/api/app-credentials?keyword=客服&status=active",
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listed = listRes.json() as PaginatedResult<AppCredentialItem>;
    expect(listed.total).toBe(1);
    expect(listed.items[0]?.id).toBe(created.credential.id);

    // Update name, rpsLimit, and disable
    const updateRes = await app.inject({
      method: "PATCH",
      url: `/api/app-credentials/${created.credential.id}`,
      headers: { cookie },
      payload: {
        name: "客服 Agent V2",
        rpsLimit: null,
        status: "disabled",
      },
    });
    expect(updateRes.statusCode).toBe(200);
    const updated = (updateRes.json() as { credential: AppCredentialItem })
      .credential;
    expect(updated.name).toBe("客服 Agent V2");
    expect(updated.rpsLimit).toBeNull();
    expect(updated.status).toBe("disabled");

    // Nonexistent valid UUID on reverse playbook grant endpoint returns 404 PLAYBOOK_NOT_FOUND
    const missingPbRes = await app.inject({
      method: "GET",
      url: "/api/playbooks/00000000-0000-4000-8000-000000000099/app-credentials",
      headers: { cookie },
    });
    expect(missingPbRes.statusCode).toBe(404);
    expect(
      (missingPbRes.json() as { error: { code: string } }).error.code,
    ).toBe("PLAYBOOK_NOT_FOUND");

    // Disabled-and-expired credential appears under disabled, NOT expired
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const expiredDisabledRes = await app.inject({
      method: "POST",
      url: "/api/app-credentials",
      headers: { cookie },
      payload: { name: "停用且过期凭证" },
    });
    expect(expiredDisabledRes.statusCode).toBe(201);
    const expiredDisabled = (
      expiredDisabledRes.json() as CreateAppCredentialResponse
    ).credential;
    await app.inject({
      method: "PATCH",
      url: `/api/app-credentials/${expiredDisabled.id}`,
      headers: { cookie },
      payload: { status: "disabled", expiresAt: pastIso },
    });
    const expiredFilterRes = await app.inject({
      method: "GET",
      url: "/api/app-credentials?status=expired",
      headers: { cookie },
    });
    expect(
      (expiredFilterRes.json() as PaginatedResult<AppCredentialItem>).items.map(
        (i) => i.id,
      ),
    ).not.toContain(expiredDisabled.id);

    // Delete
    const deleteRes = await app.inject({
      method: "DELETE",
      url: `/api/app-credentials/${created.credential.id}`,
      headers: { cookie },
    });
    expect(deleteRes.statusCode).toBe(204);
  });

  it("supports reverse playbook-side app credential grant management", async () => {
    const { app, cookie, createPublishedPlaybook } = await createTestServer();
    const pb = await createPublishedPlaybook("sync-crm", "同步 CRM");

    const createRes = await app.inject({
      method: "POST",
      url: "/api/app-credentials",
      headers: { cookie },
      payload: { name: "CRM 同步服务" },
    });
    expect(createRes.statusCode).toBe(201);
    const { credential } = createRes.json() as CreateAppCredentialResponse;

    const grantRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pb.id}/app-credentials`,
      headers: { cookie },
      payload: { credentialId: credential.id },
    });
    expect(grantRes.statusCode).toBe(200);
    const granted = (
      grantRes.json() as { items: PlaybookAppCredentialGrantItem[] }
    ).items;
    expect(granted).toHaveLength(1);
    expect(granted[0]?.credentialId).toBe(credential.id);

    const revokeRes = await app.inject({
      method: "DELETE",
      url: `/api/playbooks/${pb.id}/app-credentials/${credential.id}`,
      headers: { cookie },
    });
    expect(revokeRes.statusCode).toBe(200);
    const afterRevoke = (
      revokeRes.json() as { items: PlaybookAppCredentialGrantItem[] }
    ).items;
    expect(afterRevoke).toHaveLength(0);
  });

  it("enforces Bearer auth, explicit whitelist, RPS limit, execution audit source=api, and call logs", async () => {
    let fakeNow = 1_767_000_000_000;
    const {
      app,
      cookie,
      createPublishedPlaybook,
      setTenantStatus,
      appCredentialService,
    } = await createTestServer({ now: () => fakeNow });

    const allowedPb = await createPublishedPlaybook("allowed-pb", "已授权剧本");
    const forbiddenPb = await createPublishedPlaybook(
      "forbidden-pb",
      "未授权剧本",
    );

    const createRes = await app.inject({
      method: "POST",
      url: "/api/app-credentials",
      headers: { cookie },
      payload: {
        name: "外部研发 Agent",
        rpsLimit: 2,
        playbookIds: [allowedPb.id],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const { credential, secretKey } =
      createRes.json() as CreateAppCredentialResponse;

    // 1. Missing / malformed auth -> 401
    const noAuth = await app.inject({
      method: "POST",
      url: `/api/v1/playbooks/${allowedPb.code}/invoke`,
      payload: { input: { x: 1 } },
    });
    expect(noAuth.statusCode).toBe(401);

    // 2. Unauthorized playbook -> 403 + logged as forbidden
    const denied = await app.inject({
      method: "POST",
      url: `/api/v1/playbooks/${forbiddenPb.code}/invoke`,
      headers: {
        authorization: `Bearer ${secretKey}`,
        "x-trace-id": "trace-denied-1",
      },
      payload: { input: {} },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.headers["x-trace-id"]).toBe("trace-denied-1");

    // 3. Authorized playbook -> 200 + source=api execution audit
    const ok1 = await app.inject({
      method: "POST",
      url: `/api/v1/playbooks/${allowedPb.code}/invoke`,
      headers: {
        authorization: `Bearer ${secretKey}`,
        "x-trace-id": "trace-ok-1",
      },
      payload: { input: { orderId: "ORD-100" } },
    });
    expect(ok1.statusCode).toBe(200);
    expect(ok1.headers["x-ratelimit-limit"]).toBe("2");
    expect(ok1.headers["x-ratelimit-remaining"]).toBe("0");
    expect(ok1.headers["x-trace-id"]).toBe("trace-ok-1");
    const ok1Body = ok1.json() as ExternalInvokePlaybookResponse &
      Record<string, unknown>;
    expect(ok1Body.output).toEqual({
      echoed: { orderId: "ORD-100" },
    });
    // Ensure internal execution logs and executor metadata are stripped from external responses
    expect("logs" in ok1Body).toBe(false);
    expect("executor" in ok1Body).toBe(false);

    // 4. 3rd request within same 1s window (denied + ok1 already consumed 2) -> 429
    const limited = await app.inject({
      method: "POST",
      url: `/api/v1/playbooks/${allowedPb.code}/invoke`,
      headers: { authorization: `Bearer ${secretKey}` },
      payload: { input: { orderId: "ORD-101" } },
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();

    // 5. Advance 1.1s -> invalid timeoutMs rejected with 400 INVALID_TIMEOUT_MS
    fakeNow += 1100;
    const badTimeout = await app.inject({
      method: "POST",
      url: `/api/v1/playbooks/${allowedPb.code}/invoke`,
      headers: { authorization: `Bearer ${secretKey}` },
      payload: { input: {}, timeoutMs: "abc" as unknown as number },
    });
    expect(badTimeout.statusCode).toBe(400);
    expect((badTimeout.json() as { error: { code: string } }).error.code).toBe(
      "INVALID_TIMEOUT_MS",
    );

    // 6. RPS window still has 1 remaining slot -> valid invocation succeeds
    const ok2 = await app.inject({
      method: "POST",
      url: `/api/v1/playbooks/${allowedPb.code}/invoke`,
      headers: { authorization: `Bearer ${secretKey}` },
      payload: { input: { orderId: "ORD-102" }, version: 1, timeoutMs: 5000 },
    });
    expect(ok2.statusCode).toBe(200);

    // 7. Verify playbook_invocations recorded source="api" & createdBy="app:<name>"
    const execRes = await app.inject({
      method: "GET",
      url: "/api/playbook-executions?source=api",
      headers: { cookie },
    });
    expect(execRes.statusCode).toBe(200);
    const execs = execRes.json() as PaginatedResult<PlaybookExecutionItem>;
    expect(execs.total).toBe(2);
    expect(execs.items[0]?.source).toBe("api");
    expect(execs.items[0]?.createdBy).toBe("app:外部研发 Agent");

    // 8. Verify app_credential_logs recorded forbidden, succeeded, rate_limited, failed(bad timeout), succeeded
    const logsRes = await app.inject({
      method: "GET",
      url: `/api/app-credentials/${credential.id}/logs`,
      headers: { cookie },
    });
    expect(logsRes.statusCode).toBe(200);
    const logs = logsRes.json() as PaginatedResult<AppCredentialLogItem>;
    expect(logs.total).toBe(5);
    const outcomes = logs.items.map((l) => l.outcome).sort();
    expect(outcomes).toEqual([
      "failed",
      "forbidden",
      "rate_limited",
      "succeeded",
      "succeeded",
    ]);

    // 8. Disabled tenant rejects credential with 401
    setTenantStatus("disabled");
    const disabledTenantRes = await app.inject({
      method: "POST",
      url: `/api/v1/playbooks/${allowedPb.code}/invoke`,
      headers: { authorization: `Bearer ${secretKey}` },
      payload: { input: {} },
    });
    expect(disabledTenantRes.statusCode).toBe(401);
    setTenantStatus("active");

    // 9. Disabled credential rejects with 401
    await app.inject({
      method: "PATCH",
      url: `/api/app-credentials/${credential.id}`,
      headers: { cookie },
      payload: { status: "disabled" },
    });
    const disabledCredRes = await app.inject({
      method: "POST",
      url: `/api/v1/playbooks/${allowedPb.code}/invoke`,
      headers: { authorization: `Bearer ${secretKey}` },
      payload: { input: {} },
    });
    expect(disabledCredRes.statusCode).toBe(401);

    // 10. Retention cleanup removes logs older than future cutoff
    const deleted = await appCredentialService.cleanupExpiredLogs(
      new Date(Date.now() + 60_000),
    );
    expect(deleted).toBe(5);
  });
});
