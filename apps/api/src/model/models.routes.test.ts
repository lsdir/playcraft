import { SYSTEM_ADMIN_USERNAME } from "@pc/shared";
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
import {
  FetchModelProtocolAdapter,
  type ModelProtocolAdapter,
  validateProviderBaseUrl,
} from "./adapters.ts";
import { SecretBox, maskApiKey } from "./crypto.ts";
import { InMemoryModelProviderRepository } from "./in-memory-repository.ts";
import { ModelService } from "./service.ts";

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

describe("model management (crypto, validation, routes, isolation)", () => {
  it("encrypts and decrypts secrets round-trip and masks keys safely", () => {
    const box = new SecretBox("unit-test-secret-key");
    const encrypted = box.encrypt("sk-live-1234567890abcdef");
    expect(encrypted).not.toContain("sk-live");
    expect(box.decrypt(encrypted)).toBe("sk-live-1234567890abcdef");
    const [ver, ivHex, tagHex, dataHex] = encrypted.split(":");
    expect(() =>
      box.decrypt(`${ver}:${ivHex}:${tagHex?.slice(0, 8)}:${dataHex}`),
    ).toThrow();
    expect(maskApiKey("sk-live-1234567890abcdef")).toBe("sk-l****cdef");
    expect(maskApiKey("short")).toBe("****");
    expect(maskApiKey("")).toBe("");
  });

  it("allows public and local Ollama URLs while blocking metadata hosts and bad schemes", () => {
    expect(validateProviderBaseUrl("https://api.openai.com/v1/")).toBe(
      "https://api.openai.com/v1",
    );
    expect(validateProviderBaseUrl("http://localhost:11434/v1")).toBe(
      "http://localhost:11434/v1",
    );
    expect(() =>
      validateProviderBaseUrl("http://169.254.169.254/latest/meta-data"),
    ).toThrow();
    expect(() =>
      validateProviderBaseUrl("http://metadata.google.internal/v1"),
    ).toThrow();
    expect(() =>
      validateProviderBaseUrl("http://metadata.google.internal./v1"),
    ).toThrow();
    expect(() =>
      validateProviderBaseUrl("http://[::ffff:169.254.169.254]/v1"),
    ).toThrow();
    expect(() => validateProviderBaseUrl("file:///etc/passwd")).toThrow();
  });

  it("rejects HTTP 200 non-JSON upstream responses instead of silently succeeding", async () => {
    const htmlFetch: typeof fetch = async () =>
      new Response("<html><body>Not an API</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    const adapter = new FetchModelProtocolAdapter(htmlFetch);
    await expect(
      adapter.listRemoteModels("openai", "https://example.com/v1", "sk-test"),
    ).rejects.toThrow("模型接口返回了非 JSON 响应");
  });

  it("supports provider CRUD, encrypted key preservation, remote fetch, connectivity test, options picker, audit redaction, and tenant isolation", async () => {
    const authRepo = new InMemoryAuthRepository();
    await bootstrapAuthData(authRepo);
    const authService = new AuthService(authRepo);
    const opLogRepo = new InMemoryOperationLogRepository();
    const modelRepo = new InMemoryModelProviderRepository();

    const capturedKeys: string[] = [];
    const fakeAdapter: ModelProtocolAdapter = {
      async listRemoteModels(_protocol, _baseUrl, apiKey) {
        capturedKeys.push(apiKey);
        return [
          {
            id: "gpt-4o",
            name: "GPT-4o",
            type: "chat",
          },
          {
            id: "text-embedding-3-small",
            name: "text-embedding-3-small",
            type: "embedding",
          },
        ];
      },
      async chat(_protocol, _baseUrl, apiKey, modelId) {
        capturedKeys.push(apiKey);
        return {
          content: `hello from ${modelId}`,
          usage: { promptTokens: 5, completionTokens: 4, totalTokens: 9 },
          latencyMs: 12,
        };
      },
      async embed(_protocol, _baseUrl, apiKey) {
        capturedKeys.push(apiKey);
        return { vectors: [[0.1, 0.2, 0.3]], latencyMs: 8 };
      },
    };

    const modelService = new ModelService(
      modelRepo,
      "test-encryption-key",
      fakeAdapter,
    );

    const app = buildApp({
      authService,
      operationLogRepository: opLogRepo,
      modelService,
      logger: false,
    });

    try {
      // Login as admin and clear initial password reset.
      const loginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: {
          username: SYSTEM_ADMIN_USERNAME,
          password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
        },
      });
      const adminCookie = extractSessionCookie(loginRes.headers["set-cookie"]);
      await app.inject({
        method: "POST",
        url: "/api/auth/change-password",
        headers: { cookie: adminCookie },
        payload: {
          currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
          newPassword: "new-admin-password",
        },
      });

      const defaultTenantId = loginRes.json().user.tenantId as string;

      // 1. Create provider with API key.
      const createRes = await app.inject({
        method: "POST",
        url: "/api/admin/model-providers",
        headers: { cookie: adminCookie },
        payload: {
          code: "openai-main",
          name: "OpenAI Main",
          protocol: "openai",
          baseUrl: "https://api.openai.com/v1/",
          apiKey: "sk-proj-secret1234567890",
          models: [
            {
              id: "gpt-4o",
              name: "GPT-4o",
              type: "chat",
              enabled: true,
              metadata: {
                contextWindow: 128000,
                maxOutputTokens: 16384,
                inputModalities: ["text", "image"],
                outputModalities: ["text"],
                ownedBy: "openai",
                raw: { id: "gpt-4o", context_window: 128000 },
              },
            },
            {
              id: "gpt-4o-mini",
              name: "GPT-4o mini",
              type: "chat",
              enabled: false,
            },
            {
              id: "text-embedding-3-small",
              name: "Embedding Small",
              type: "embedding",
              enabled: true,
            },
          ],
        },
      });
      expect(createRes.statusCode).toBe(201);
      const provider = createRes.json().provider;
      expect(provider.baseUrl).toBe("https://api.openai.com/v1");
      expect(provider.hasApiKey).toBe(true);
      expect(provider.apiKeyMasked).toBe("sk-p****7890");
      expect(provider.apiKeyEncrypted).toBeUndefined();
      expect(provider.models[0].metadata).toEqual({
        contextWindow: 128000,
        maxOutputTokens: 16384,
        inputModalities: ["text", "image"],
        outputModalities: ["text"],
        ownedBy: "openai",
        raw: { id: "gpt-4o", context_window: 128000 },
      });

      // Audit log must redact apiKey.
      const logsRes = await app.inject({
        method: "GET",
        url: "/api/admin/operation-logs?action=model_provider.create",
        headers: { cookie: adminCookie },
      });
      expect(logsRes.json().items[0].requestBody.apiKey).toBe("******");

      // 2. Updating provider with blank apiKey preserves existing encrypted key.
      const patchRes = await app.inject({
        method: "PATCH",
        url: `/api/admin/model-providers/${provider.id}`,
        headers: { cookie: adminCookie },
        payload: { description: "Updated desc", apiKey: "" },
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json().provider.apiKeyMasked).toBe("sk-p****7890");

      // 3. Fetch remote models & test connectivity use decrypted key.
      const fetchRes = await app.inject({
        method: "POST",
        url: `/api/admin/model-providers/${provider.id}/fetch-models`,
        headers: { cookie: adminCookie },
      });
      expect(fetchRes.statusCode).toBe(200);
      expect(fetchRes.json().models).toHaveLength(2);

      const testChatRes = await app.inject({
        method: "POST",
        url: `/api/admin/model-providers/${provider.id}/test`,
        headers: { cookie: adminCookie },
        payload: { modelId: "gpt-4o" },
      });
      expect(testChatRes.statusCode).toBe(200);
      expect(testChatRes.json().ok).toBe(true);
      expect(testChatRes.json().message).toContain("gpt-4o");

      const testEmbedRes = await app.inject({
        method: "POST",
        url: `/api/admin/model-providers/${provider.id}/test`,
        headers: { cookie: adminCookie },
        payload: { modelId: "text-embedding-3-small" },
      });
      expect(testEmbedRes.statusCode).toBe(200);
      expect(testEmbedRes.json().ok).toBe(true);
      expect(capturedKeys.every((k) => k === "sk-proj-secret1234567890")).toBe(
        true,
      );

      // 4. Unified ModelService.chat & embed work directly for downstream features.
      const chatResult = await modelService.chat(defaultTenantId, {
        providerId: provider.id,
        modelId: "gpt-4o",
        messages: [{ role: "user", content: "hi" }],
      });
      expect(chatResult.content).toBe("hello from gpt-4o");
      expect(chatResult.providerName).toBe("OpenAI Main");

      // Disabled model cannot be invoked.
      await expect(
        modelService.chat(defaultTenantId, {
          providerId: provider.id,
          modelId: "gpt-4o-mini",
          messages: [{ role: "user", content: "hi" }],
        }),
      ).rejects.toThrow();

      // 5. /api/models/options returns only enabled models filtered by type.
      const optionsRes = await app.inject({
        method: "GET",
        url: "/api/models/options?modelType=chat",
        headers: { cookie: adminCookie },
      });
      expect(optionsRes.statusCode).toBe(200);
      expect(optionsRes.json().groups).toHaveLength(1);
      expect(optionsRes.json().groups[0].providerCode).toBe("openai-main");
      expect(
        optionsRes
          .json()
          .groups[0].models.map((m: { modelId: string }) => m.modelId),
      ).toEqual(["gpt-4o"]);

      // Duplicate provider code within the same tenant is rejected with 409.
      const dupCodeRes = await app.inject({
        method: "POST",
        url: "/api/admin/model-providers",
        headers: { cookie: adminCookie },
        payload: {
          code: "openai-main",
          name: "OpenAI Duplicate",
          protocol: "openai",
          baseUrl: "https://api.openai.com/v1",
        },
      });
      expect(dupCodeRes.statusCode).toBe(409);

      // 6. Strict tenant isolation: another tenant cannot see or invoke default tenant's providers.
      const createTenantRes = await app.inject({
        method: "POST",
        url: "/api/admin/tenants",
        headers: { cookie: adminCookie },
        payload: { code: "acme", name: "Acme" },
      });
      const acmeId = createTenantRes.json().tenant.id as string;

      await app.inject({
        method: "POST",
        url: "/api/auth/switch-tenant",
        headers: { cookie: adminCookie },
        payload: { tenantId: acmeId },
      });

      const acmeListRes = await app.inject({
        method: "GET",
        url: "/api/admin/model-providers",
        headers: { cookie: adminCookie },
      });
      expect(acmeListRes.statusCode).toBe(200);
      expect(acmeListRes.json().items).toEqual([]);

      const crossTenantDelete = await app.inject({
        method: "DELETE",
        url: `/api/admin/model-providers/${provider.id}`,
        headers: { cookie: adminCookie },
      });
      expect(crossTenantDelete.statusCode).toBe(404);

      // 7. Creating a provider without explicit models auto-fetches from upstream.
      const autoSyncRes = await app.inject({
        method: "POST",
        url: "/api/admin/model-providers",
        headers: { cookie: adminCookie },
        payload: {
          code: "acme-autosync",
          name: "Acme AutoSync",
          protocol: "openai",
          baseUrl: "https://api.openai.com/v1",
          apiKey: "sk-acme-autosync-key",
        },
      });
      expect(autoSyncRes.statusCode).toBe(201);
      expect(autoSyncRes.json().autoSyncedCount).toBe(2);
      expect(
        autoSyncRes.json().provider.models.map((m: { id: string }) => m.id),
      ).toEqual(["gpt-4o", "text-embedding-3-small"]);
    } finally {
      await app.close();
    }
  });
});
