import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  type PlaybookDetail,
  type PlaybookModelChatResponse,
  SYSTEM_ADMIN_USERNAME,
  formatPlaybookModelAlias,
} from "@pc/shared";
import { describe, expect, it, vi } from "vitest";
import { executePlaybookIsolated } from "../../../runtime/src/executor.ts";
import { buildApp } from "../app.ts";
import {
  SYSTEM_ADMIN_DEFAULT_PASSWORD,
  bootstrapAuthData,
} from "../auth/bootstrap.ts";
import { InMemoryAuthRepository } from "../auth/in-memory-repository.ts";
import { AuthService } from "../auth/service.ts";
import { SESSION_COOKIE_NAME } from "../auth/session.ts";
import { InMemoryModelProviderRepository } from "../model/in-memory-repository.ts";
import { ModelService } from "../model/service.ts";
import {
  MAX_CALLBACK_TOKEN_LENGTH,
  issuePlaybookCallbackToken,
} from "./callback-token.ts";
import { InMemoryPlaybookExecutionRepository } from "./execution-repository.ts";
import { InMemoryPlaybookRepository } from "./in-memory-repository.ts";
import type { PlaybookRunner } from "./runner.ts";
import { PlaybookService } from "./service.ts";

const TEST_SECRET = "test-model-callback-secret";
const TEST_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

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
  const modelRepo = new InMemoryModelProviderRepository();
  const modelService = new ModelService(modelRepo, TEST_ENCRYPTION_KEY);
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
        durationMs: 10,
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
      llmUrl: "http://127.0.0.1:3000/api/internal/playbooks/llm",
    },
    modelService,
  );

  const app = buildApp({
    authService,
    modelService,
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
  return {
    app,
    cookie,
    tenantId: defaultTenant?.id ?? "",
    modelService,
    playbookRepo,
  };
}

describe("playbook model bindings and internal llm route", () => {
  it("validates, strips on publish, enriches on detail read, and preserves on restore", async () => {
    const { app, cookie, modelService, tenantId, playbookRepo } =
      await setupServer();

    const { provider } = await modelService.createProvider(tenantId, {
      code: "openrouter",
      name: "OpenRouter",
      protocol: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "sk-or-test",
      models: [
        {
          id: "anthropic/claude-sonnet-4",
          name: "Claude Sonnet 4",
          type: "chat",
          enabled: true,
        },
        {
          id: "text-embedding-3-small",
          name: "Embedding",
          type: "embedding",
          enabled: true,
        },
      ],
    });

    const createRes = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie },
      payload: { code: "ai-triage", name: "AI 分诊" },
    });
    expect(createRes.statusCode).toBe(201);
    const pbId = (createRes.json() as PlaybookDetail).id;

    // Embedding model must be rejected.
    const badRes = await app.inject({
      method: "PATCH",
      url: `/api/playbooks/${pbId}/draft`,
      headers: { cookie },
      payload: {
        design: {
          dependencies: {
            models: [
              {
                alias: "wrong",
                providerId: provider.id,
                modelId: "text-embedding-3-small",
              },
            ],
          },
        },
      },
    });
    expect(badRes.statusCode).toBe(400);

    // Chat model alias is normalized to `${modelId}@${providerCode}`.
    const expectedAlias = formatPlaybookModelAlias(
      "anthropic/claude-sonnet-4",
      "openrouter",
    );
    const saveRes = await app.inject({
      method: "PATCH",
      url: `/api/playbooks/${pbId}/draft`,
      headers: { cookie },
      payload: {
        develop: {
          code: "export async function execute(input: any) { return input; }",
        },
        design: {
          dependencies: {
            models: [
              {
                alias: "ignored-custom-alias",
                providerId: provider.id,
                modelId: "anthropic/claude-sonnet-4",
              },
            ],
          },
        },
      },
    });
    expect(saveRes.statusCode).toBe(200);
    const saved = saveRes.json() as PlaybookDetail;
    expect(saved.design.dependencies.models).toEqual([
      {
        alias: expectedAlias,
        providerId: provider.id,
        modelId: "anthropic/claude-sonnet-4",
        providerCode: "openrouter",
        providerName: "OpenRouter",
        modelName: "Claude Sonnet 4",
      },
    ]);

    for (const stage of ["requirements", "design", "develop"] as const) {
      await app.inject({
        method: "POST",
        url: `/api/playbooks/${pbId}/stages/${stage}/confirm`,
        headers: { cookie },
      });
    }
    await app.inject({
      method: "POST",
      url: `/api/playbooks/${pbId}/test`,
      headers: { cookie },
      payload: {},
    });

    const publishRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pbId}/publish`,
      headers: { cookie },
      payload: { changelog: "v1" },
    });
    expect(publishRes.statusCode).toBe(200);
    const published = publishRes.json() as PlaybookDetail;
    const v1Id = published.activeVersionId ?? "";
    expect(published.design.dependencies.models).toEqual([
      {
        alias: expectedAlias,
        providerId: provider.id,
        modelId: "anthropic/claude-sonnet-4",
        providerCode: "openrouter",
        providerName: "OpenRouter",
        modelName: "Claude Sonnet 4",
      },
    ]);

    // Stored version dependencies strip display metadata to minimal fields.
    const storedV1 = await playbookRepo.findVersionById(tenantId, pbId, v1Id);
    expect(storedV1?.design.dependencies.models).toEqual([
      {
        alias: expectedAlias,
        providerId: provider.id,
        modelId: "anthropic/claude-sonnet-4",
      },
    ]);

    // Detail read enriches providerCode, providerName, modelName via batched lookup.
    const detailRes = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pbId}`,
      headers: { cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(
      (detailRes.json() as PlaybookDetail).design.dependencies.models,
    ).toEqual([
      {
        alias: expectedAlias,
        providerId: provider.id,
        modelId: "anthropic/claude-sonnet-4",
        providerCode: "openrouter",
        providerName: "OpenRouter",
        modelName: "Claude Sonnet 4",
      },
    ]);

    // Publish v2 without models, then restore v1 to draft -> models come back.
    await app.inject({
      method: "PATCH",
      url: `/api/playbooks/${pbId}/draft`,
      headers: { cookie },
      payload: { design: { dependencies: { models: [] } } },
    });
    for (const stage of ["requirements", "design", "develop"] as const) {
      await app.inject({
        method: "POST",
        url: `/api/playbooks/${pbId}/stages/${stage}/confirm`,
        headers: { cookie },
      });
    }
    await app.inject({
      method: "POST",
      url: `/api/playbooks/${pbId}/test`,
      headers: { cookie },
      payload: {},
    });
    await app.inject({
      method: "POST",
      url: `/api/playbooks/${pbId}/publish`,
      headers: { cookie },
      payload: { changelog: "v2" },
    });
    const restoreRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pbId}/versions/${v1Id}/restore`,
      headers: { cookie },
    });
    expect(restoreRes.statusCode).toBe(200);
    expect(
      (restoreRes.json() as PlaybookDetail).design.dependencies.models,
    ).toEqual([
      {
        alias: expectedAlias,
        providerId: provider.id,
        modelId: "anthropic/claude-sonnet-4",
        providerCode: "openrouter",
        providerName: "OpenRouter",
        modelName: "Claude Sonnet 4",
      },
    ]);
  });

  it("rejects unauthorized and unbound model calls on /api/internal/playbooks/llm", async () => {
    const { app, tenantId } = await setupServer();

    const unauth = await app.inject({
      method: "POST",
      url: "/api/internal/playbooks/llm",
      payload: { alias: "gpt-4o@openai", request: { prompt: "hi" } },
    });
    expect(unauth.statusCode).toBe(401);

    const token = issuePlaybookCallbackToken(
      {
        tenantId,
        parentExecutionId: "exec-1",
        traceId: "trace-1",
        callDepth: 0,
        actorUsername: "admin",
        allowedPlaybooks: [],
        allowedModels: [],
      },
      TEST_SECRET,
    );

    const unbound = await app.inject({
      method: "POST",
      url: "/api/internal/playbooks/llm",
      headers: { authorization: `Bearer ${token}` },
      payload: { alias: "gpt-4o@openai", request: { prompt: "hi" } },
    });
    expect(unbound.statusCode).toBe(200);
    expect(unbound.json()).toMatchObject({
      ok: false,
      error: { code: "MODEL_UNAVAILABLE" },
    });

    const badRoleToken = issuePlaybookCallbackToken(
      {
        tenantId,
        parentExecutionId: "exec-1",
        traceId: "trace-1",
        callDepth: 0,
        actorUsername: "admin",
        allowedPlaybooks: [],
        allowedModels: [
          { alias: "gpt-4o@openai", providerId: "p-1", modelId: "gpt-4o" },
        ],
      },
      TEST_SECRET,
    );
    const badRole = await app.inject({
      method: "POST",
      url: "/api/internal/playbooks/llm",
      headers: { authorization: `Bearer ${badRoleToken}` },
      payload: {
        alias: "gpt-4o@openai",
        request: { messages: [{ role: "tool", content: "bad" }] },
      },
    });
    expect(badRole.statusCode).toBe(400);

    // Oversized callback tokens are rejected before hitting HTTP 431.
    const hugeModels = Array.from({ length: 50 }, (_, idx) => ({
      alias: `${"m".repeat(120)}-${idx}@${"p".repeat(55)}`,
      providerId: `00000000-0000-0000-0000-${String(idx).padStart(12, "0")}`,
      modelId: `${"m".repeat(120)}-${idx}`,
    }));
    expect(() =>
      issuePlaybookCallbackToken(
        {
          tenantId,
          parentExecutionId: "exec-1",
          traceId: "trace-1",
          callDepth: 0,
          actorUsername: "admin",
          allowedPlaybooks: [],
          allowedModels: hugeModels,
        },
        TEST_SECRET,
      ),
    ).toThrow(/回调令牌大小限制/);
    expect(MAX_CALLBACK_TOKEN_LENGTH).toBe(12_288);

    // Upstream errors are sanitized before returning to sandbox code.
    const { modelService } = await setupServer();
    vi.spyOn(modelService, "chatForPlaybook").mockRejectedValueOnce(
      new Error("upstream 401 sk-secret-fragment at https://internal.local"),
    );
    const failApp = buildApp({
      authService: new AuthService(new InMemoryAuthRepository(), 7),
      modelService,
      playbookService: new PlaybookService(new InMemoryPlaybookRepository()),
      playbookCallbackSecret: TEST_SECRET,
      logger: false,
    });
    const failRes = await failApp.inject({
      method: "POST",
      url: "/api/internal/playbooks/llm",
      headers: { authorization: `Bearer ${badRoleToken}` },
      payload: { alias: "gpt-4o@openai", request: { prompt: "hi" } },
    });
    expect(failRes.statusCode).toBe(200);
    expect(failRes.json()).toMatchObject({
      ok: false,
      error: {
        code: "MODEL_CALL_FAILED",
        message: "模型调用失败，请检查模型配置或稍后重试",
      },
    });
    expect(JSON.stringify(failRes.json())).not.toContain("sk-secret-fragment");
    vi.restoreAllMocks();
  });

  it("forwards ctx.model().chat() through runtime RPC and logs token summary without prompt text", async () => {
    const receivedBodies: Array<{ alias: string; request: unknown }> = [];
    const mockApi = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        alias: string;
        request: unknown;
      };
      receivedBodies.push(body);
      const data: PlaybookModelChatResponse = {
        text: '{"category":"billing","urgent":true}',
        object: { category: "billing", urgent: true },
        usage: { inputTokens: 120, outputTokens: 35, totalTokens: 155 },
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, data, durationMs: 42 }));
    });

    await new Promise<void>((resolve) =>
      mockApi.listen(0, "127.0.0.1", resolve),
    );
    const port = (mockApi.address() as AddressInfo).port;
    const ref = "anthropic/claude-sonnet-4@openrouter";

    try {
      const result = await executePlaybookIsolated({
        invocationId: "inv-model-1",
        tenantId: "t-1",
        sourceCode: `
          export async function execute(input, ctx) {
            const res = await ctx.model("${ref}").chat({
              prompt: String(input.secretPrompt),
              outputSchema: {
                type: "object",
                properties: {
                  category: { type: "string" },
                  urgent: { type: "boolean" }
                },
                required: ["category", "urgent"]
              }
            });
            return {
              category: res.object.category,
              urgent: res.object.urgent,
              totalTokens: res.usage.totalTokens
            };
          }
        `,
        input: { secretPrompt: "TOP_SECRET_USER_TEXT" },
        timeoutMs: 10_000,
        resolvedModels: [
          {
            alias: ref,
            providerId: "prov-1",
            modelId: "anthropic/claude-sonnet-4",
          },
        ],
        llmCallbackUrl: `http://127.0.0.1:${port}/api/internal/playbooks/llm`,
        callbackToken: "tok-123",
      });

      expect(result.ok).toBe(true);
      expect(result.output).toEqual({
        category: "billing",
        urgent: true,
        totalTokens: 155,
      });
      expect(receivedBodies).toHaveLength(1);
      expect(receivedBodies[0]?.alias).toBe(ref);

      const summaryLog = result.logs.find((l) =>
        l.message.includes(`调用模型 ${ref} 成功`),
      );
      expect(summaryLog?.message).toContain("in: 120, out: 35");
      expect(JSON.stringify(result.logs)).not.toContain("TOP_SECRET_USER_TEXT");
    } finally {
      await new Promise<void>((resolve) => mockApi.close(() => resolve()));
      vi.restoreAllMocks();
    }
  });
});
