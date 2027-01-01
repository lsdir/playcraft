import {
  MAX_PLAYBOOK_CALL_DEPTH,
  type PaginatedResult,
  type PlaybookDetail,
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
import {
  issuePlaybookCallbackToken,
  verifyPlaybookCallbackToken,
} from "./callback-token.ts";
import { InMemoryPlaybookExecutionRepository } from "./execution-repository.ts";
import { InMemoryPlaybookRepository } from "./in-memory-repository.ts";
import type { PlaybookRunner } from "./runner.ts";
import { PlaybookService } from "./service.ts";

const TEST_SECRET = "test-callback-secret-key";

function extractSessionCookie(
  setCookieHeader: string | string[] | undefined,
): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = list.find((item) => item.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) throw new Error("Missing session cookie");
  return found.split(";")[0] ?? "";
}

async function setupServer() {
  const authRepo = new InMemoryAuthRepository();
  await bootstrapAuthData(authRepo);
  const authService = new AuthService(authRepo, 7);
  const playbookRepo = new InMemoryPlaybookRepository();
  const executionRepo = new InMemoryPlaybookExecutionRepository();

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
      return {
        invocationId: request.invocationId,
        ok: true,
        output: { echoed: request.input },
        logs: [],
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
    {
      secret: TEST_SECRET,
      url: "http://127.0.0.1:3000/api/internal/playbooks/invoke",
    },
  );

  const app = buildApp({
    authService,
    playbookService,
    playbookExecutionRepository: executionRepo,
    playbookCallbackSecret: TEST_SECRET,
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
  const cookie = extractSessionCookie(loginRes.headers["set-cookie"]);
  await app.inject({
    method: "POST",
    url: "/api/auth/change-password",
    headers: { cookie },
    payload: {
      currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
      newPassword: "NewAdminPassword!123",
    },
  });

  const defaultTenant = await authRepo.findTenantByCode("default");
  return { app, cookie, tenantId: defaultTenant?.id ?? "", executionRepo };
}

describe("playbook callback token", () => {
  it("issues, verifies, rejects tampering, and rejects expired tokens", () => {
    const token = issuePlaybookCallbackToken(
      {
        tenantId: "t-1",
        parentExecutionId: "p-1",
        traceId: "tr-1",
        callDepth: 0,
        actorUsername: "admin",
        allowedPlaybooks: [
          {
            alias: "sub",
            playbookId: "pb-2",
            playbookVersionId: "pbv-1",
          },
        ],
      },
      TEST_SECRET,
      60_000,
    );
    const claims = verifyPlaybookCallbackToken(token, TEST_SECRET);
    expect(claims?.traceId).toBe("tr-1");
    expect(verifyPlaybookCallbackToken(`${token}x`, TEST_SECRET)).toBeNull();
    expect(verifyPlaybookCallbackToken(token, "wrong-secret")).toBeNull();

    const expired = issuePlaybookCallbackToken(
      {
        tenantId: "t-1",
        parentExecutionId: "p-1",
        traceId: "tr-1",
        callDepth: 0,
        actorUsername: "admin",
        allowedPlaybooks: [],
      },
      TEST_SECRET,
      -1000,
    );
    expect(verifyPlaybookCallbackToken(expired, TEST_SECRET)).toBeNull();
  });
});

describe("playbook chaining internal invoke route", () => {
  it("rejects missing or invalid callback token with 401", async () => {
    const { app } = await setupServer();
    const res = await app.inject({
      method: "POST",
      url: "/api/internal/playbooks/invoke",
      payload: { alias: "child", input: {} },
    });
    expect(res.statusCode).toBe(401);
  });

  it("invokes pinned child version, propagates traceId & parentExecutionId, and enforces max depth 12", async () => {
    const { app, cookie, tenantId } = await setupServer();

    // Create & publish child playbook B
    const createChild = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie },
      payload: { code: "child-pb", name: "子剧本" },
    });
    const child = createChild.json<PlaybookDetail>();
    await app.inject({
      method: "PATCH",
      url: `/api/playbooks/${child.id}/draft`,
      headers: { cookie },
      payload: {
        develop: {
          code: "export async function execute(input: any) { return input; }",
        },
        testCases: [],
      },
    });
    for (const stage of ["requirements", "design", "develop"] as const) {
      await app.inject({
        method: "POST",
        url: `/api/playbooks/${child.id}/stages/${stage}/confirm`,
        headers: { cookie },
      });
    }
    await app.inject({
      method: "POST",
      url: `/api/playbooks/${child.id}/test`,
      headers: { cookie },
      payload: {},
    });
    const pubChildRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${child.id}/publish`,
      headers: { cookie },
      payload: { changelog: "v1" },
    });
    const pubChild = pubChildRes.json<PlaybookDetail>();
    const childVersionId = pubChild.activeVersionId ?? "";

    // Create & publish parent playbook A with dependency on B@v1
    const createParent = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie },
      payload: { code: "parent-pb", name: "父剧本" },
    });
    const parent = createParent.json<PlaybookDetail>();
    await app.inject({
      method: "PATCH",
      url: `/api/playbooks/${parent.id}/draft`,
      headers: { cookie },
      payload: {
        develop: {
          code: 'export async function execute(input: any, ctx: any) { return ctx.playbook("sub").call(input); }',
        },
        design: {
          dependencies: {
            playbooks: [
              {
                alias: "sub",
                playbookId: child.id,
                playbookVersionId: childVersionId,
              },
            ],
          },
        },
        testCases: [],
      },
    });
    for (const stage of ["requirements", "design", "develop"] as const) {
      await app.inject({
        method: "POST",
        url: `/api/playbooks/${parent.id}/stages/${stage}/confirm`,
        headers: { cookie },
      });
    }
    await app.inject({
      method: "POST",
      url: `/api/playbooks/${parent.id}/test`,
      headers: { cookie },
      payload: {},
    });
    const pubParentRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${parent.id}/publish`,
      headers: { cookie },
      payload: { changelog: "v1" },
    });
    expect(pubParentRes.statusCode).toBe(200);
    const pubParent = pubParentRes.json<PlaybookDetail>();
    expect(pubParent.versions[0]?.design.dependencies.playbooks).toEqual([
      {
        alias: "sub",
        playbookId: child.id,
        playbookVersionId: childVersionId,
        playbookCode: "child-pb",
        playbookName: "子剧本",
        playbookVersion: 1,
      },
    ]);

    // Invoke child via internal callback token
    const token = issuePlaybookCallbackToken(
      {
        tenantId,
        parentExecutionId: "00000000-0000-0000-0000-000000000099",
        traceId: "trace-chain-1",
        callDepth: 0,
        actorUsername: "admin",
        allowedPlaybooks: [
          {
            alias: "sub",
            playbookId: child.id,
            playbookVersionId: childVersionId,
          },
        ],
      },
      TEST_SECRET,
    );
    const callRes = await app.inject({
      method: "POST",
      url: "/api/internal/playbooks/invoke",
      headers: { authorization: `Bearer ${token}` },
      payload: { alias: "sub", input: { hello: "world" } },
    });
    expect(callRes.statusCode).toBe(200);
    const callBody = callRes.json<PlaybookExecutionResult>();
    expect(callBody.ok).toBe(true);
    expect(callBody.output).toEqual({ echoed: { hello: "world" } });

    const listRes = await app.inject({
      method: "GET",
      url: "/api/playbook-executions?traceId=trace-chain-1",
      headers: { cookie },
    });
    const list = listRes.json<PaginatedResult<PlaybookExecutionItem>>();
    expect(list.total).toBe(1);
    expect(list.items[0]?.createdBy).toBe("admin");
    expect(list.items[0]?.parentExecutionId).toBe(
      "00000000-0000-0000-0000-000000000099",
    );

    // Unbound alias fails cleanly
    const unboundRes = await app.inject({
      method: "POST",
      url: "/api/internal/playbooks/invoke",
      headers: { authorization: `Bearer ${token}` },
      payload: { alias: "unknown", input: {} },
    });
    expect(unboundRes.json<PlaybookExecutionResult>().ok).toBe(false);

    // Depth exceeding MAX_PLAYBOOK_CALL_DEPTH returns PLAYBOOK_MAX_DEPTH_EXCEEDED
    const deepToken = issuePlaybookCallbackToken(
      {
        tenantId,
        parentExecutionId: "00000000-0000-0000-0000-000000000099",
        traceId: "trace-chain-deep",
        callDepth: MAX_PLAYBOOK_CALL_DEPTH,
        actorUsername: "admin",
        allowedPlaybooks: [
          {
            alias: "sub",
            playbookId: child.id,
            playbookVersionId: childVersionId,
          },
        ],
      },
      TEST_SECRET,
    );
    const deepRes = await app.inject({
      method: "POST",
      url: "/api/internal/playbooks/invoke",
      headers: { authorization: `Bearer ${deepToken}` },
      payload: { alias: "sub", input: {} },
    });
    expect(deepRes.json<PlaybookExecutionResult>().error?.code).toBe(
      "PLAYBOOK_MAX_DEPTH_EXCEEDED",
    );
  });
});
