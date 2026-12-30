import type {
  ExternalExecutionDetail,
  ExternalSubmitExecutionResponse,
  ExternalWhoamiResponse,
  OAuthTokenResponse,
} from "@pc/shared";
import { describe, expect, it, vi } from "vitest";
import { PlaycraftClient } from "./client.js";
import { type PlaycraftApiError, PlaycraftTimeoutError } from "./errors.js";

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("PlaycraftClient", () => {
  it("sends API key auth, submits executions, and polls waitForExecution until terminal", async () => {
    let pollCount = 0;
    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = String(input);
      expect((init?.headers as Record<string, string>)?.authorization).toBe(
        "Bearer pc_sk_test_123",
      );

      if (url.endsWith("/api/v1/playbooks/echo/executions")) {
        const accepted: ExternalSubmitExecutionResponse = {
          executionId: "exec-1",
          traceId: "trace-1",
          status: "pending",
          createdAt: "2026-12-30T00:00:00.000Z",
        };
        return jsonResponse(accepted, 202, { "x-trace-id": "trace-1" });
      }

      if (url.endsWith("/api/v1/executions/exec-1")) {
        pollCount += 1;
        const status = pollCount === 1 ? "running" : "succeeded";
        const detail: ExternalExecutionDetail = {
          id: "exec-1",
          traceId: "trace-1",
          parentExecutionId: null,
          playbookId: "pb-1",
          playbookCode: "echo",
          playbookName: "Echo",
          versionId: "v-1",
          versionNumber: 1,
          source: "api",
          status,
          errorCode: null,
          errorMessage: "",
          executor: null,
          durationMs: status === "succeeded" ? 42 : null,
          createdBy: "app:test",
          createdAt: "2026-12-30T00:00:00.000Z",
          startedAt: "2026-12-30T00:00:00.100Z",
          finishedAt:
            status === "succeeded" ? "2026-12-30T00:00:00.142Z" : null,
          input: { hello: "world" },
          output: status === "succeeded" ? { echoed: "world" } : null,
          logs: [],
        };
        return jsonResponse(detail);
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const client = new PlaycraftClient({
      baseUrl: "https://playcraft.example.com/",
      apiKey: "pc_sk_test_123",
      fetch: mockFetch,
    });

    const statuses: string[] = [];
    const result = await client.runPlaybook("echo", {
      input: { hello: "world" },
      pollIntervalMs: 50,
      onProgress: (exec) => statuses.push(exec.status),
    });

    expect(result.status).toBe("succeeded");
    expect(result.output).toEqual({ echoed: "world" });
    expect(statuses).toEqual(["running", "succeeded"]);
  });

  it("auto-refreshes OAuth access token on 401 and invokes onTokenRefresh", async () => {
    const onTokenRefresh = vi.fn();
    let whoamiCalls = 0;

    const mockFetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/api/v1/whoami")) {
        whoamiCalls += 1;
        const auth = (init?.headers as Record<string, string>)?.authorization;
        if (auth === "Bearer pc_oat_expired") {
          return jsonResponse(
            { error: { code: "UNAUTHENTICATED", message: "访问令牌已过期" } },
            401,
          );
        }
        expect(auth).toBe("Bearer pc_oat_fresh");
        const body: ExternalWhoamiResponse = {
          authType: "oauth_user",
          actor: "alice",
          username: "alice",
          userId: "u-1",
          tenant: {
            id: "t-1",
            code: "default",
            name: "Default",
            status: "active",
          },
          permissions: ["playbook:read"],
        };
        return jsonResponse(body);
      }

      if (url.endsWith("/api/oauth/token")) {
        const refreshed: OAuthTokenResponse = {
          tokenType: "Bearer",
          accessToken: "pc_oat_fresh",
          refreshToken: "pc_ort_fresh",
          expiresIn: 3600,
          refreshExpiresIn: 86400,
          permissions: ["playbook:read"],
          tenant: {
            id: "t-1",
            code: "default",
            name: "Default",
            status: "active",
          },
        };
        return jsonResponse(refreshed);
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const client = new PlaycraftClient({
      baseUrl: "http://127.0.0.1:3001",
      accessToken: "pc_oat_expired",
      refreshToken: "pc_ort_old",
      onTokenRefresh,
      fetch: mockFetch,
    });

    const info = await client.whoami();
    expect(info.actor).toBe("alice");
    expect(whoamiCalls).toBe(2);
    expect(onTokenRefresh).toHaveBeenCalledTimes(1);
  });

  it("throws PlaycraftApiError with traceId and PlaycraftTimeoutError when polling times out", async () => {
    const client = new PlaycraftClient({
      baseUrl: "http://127.0.0.1:3001",
      apiKey: "pc_sk_err",
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith("/api/v1/playbooks/missing")) {
          return jsonResponse(
            { error: { code: "PLAYBOOK_NOT_FOUND", message: "剧本不存在" } },
            404,
            { "x-trace-id": "trace-404" },
          );
        }
        return jsonResponse({
          id: "exec-slow",
          traceId: "trace-slow",
          parentExecutionId: null,
          playbookId: "pb-1",
          playbookCode: "slow",
          playbookName: "Slow",
          versionId: "v-1",
          versionNumber: 1,
          source: "api",
          status: "running",
          errorCode: null,
          errorMessage: "",
          executor: null,
          durationMs: null,
          createdBy: "app:test",
          createdAt: "2026-12-30T00:00:00.000Z",
          startedAt: "2026-12-30T00:00:00.000Z",
          finishedAt: null,
          input: {},
          output: null,
          logs: [],
        });
      },
    });

    await expect(client.getPlaybook("missing")).rejects.toMatchObject({
      name: "PlaycraftApiError",
      status: 404,
      code: "PLAYBOOK_NOT_FOUND",
      traceId: "trace-404",
    } satisfies Partial<PlaycraftApiError>);

    await expect(
      client.waitForExecution("exec-slow", {
        pollIntervalMs: 50,
        timeoutMs: 80,
      }),
    ).rejects.toBeInstanceOf(PlaycraftTimeoutError);
  });
});
