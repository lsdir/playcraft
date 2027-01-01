import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  ExternalExecutionDetail,
  ExternalSubmitExecutionResponse,
  ExternalWhoamiResponse,
  OAuthTokenResponse,
} from "@pc/shared";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "./cli.js";
import { credentialsFilePath, loadCredentialsStore } from "./credentials.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("playcraft CLI", () => {
  const tempDirs: string[] = [];

  async function makeTempConfigDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "playcraft-cli-test-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  it("supports API key env auth, --json stdout purity, and non-zero exit code on failed --wait run", async () => {
    const configDir = await makeTempConfigDir();
    let stdout = "";
    let stderr = "";

    const mockFetch: typeof globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/whoami")) {
        const res: ExternalWhoamiResponse = {
          authType: "app_credential",
          actor: "app:ci-bot",
          credentialId: "c-1",
          credentialName: "ci-bot",
          tenant: {
            id: "t-1",
            code: "default",
            name: "Default",
            status: "active",
          },
          permissions: ["playbook:read"],
        };
        return jsonResponse(res);
      }
      if (url.endsWith("/api/v1/playbooks/fail-pb/executions")) {
        const accepted: ExternalSubmitExecutionResponse = {
          executionId: "exec-fail",
          traceId: "trace-fail",
          status: "pending",
          createdAt: "2026-12-30T00:00:00.000Z",
        };
        return jsonResponse(accepted, 202);
      }
      if (url.endsWith("/api/v1/executions/exec-fail")) {
        const detail: ExternalExecutionDetail = {
          id: "exec-fail",
          traceId: "trace-fail",
          parentExecutionId: null,
          playbookId: "pb-1",
          playbookCode: "fail-pb",
          playbookName: "Fail PB",
          versionId: "v-1",
          versionNumber: 1,
          source: "api",
          status: "failed",
          errorCode: "RUNTIME_ERROR",
          errorMessage: "boom",
          executor: null,
          durationMs: 15,
          createdBy: "app:ci-bot",
          createdAt: "2026-12-30T00:00:00.000Z",
          startedAt: "2026-12-30T00:00:00.000Z",
          finishedAt: "2026-12-30T00:00:00.015Z",
          input: { a: 1 },
          output: null,
          logs: [],
        };
        return jsonResponse(detail);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const env = {
      PLAYCRAFT_URL: "http://127.0.0.1:3001",
      PLAYCRAFT_API_KEY: "pc_sk_ci_123",
    };

    const whoamiCode = await runCli(["whoami", "--json"], {
      stdout: (s) => {
        stdout += s;
      },
      stderr: (s) => {
        stderr += s;
      },
      env,
      configDir,
      fetch: mockFetch,
    });
    expect(whoamiCode).toBe(0);
    expect(JSON.parse(stdout).actor).toBe("app:ci-bot");

    stdout = "";
    stderr = "";
    const runCode = await runCli(
      [
        "run",
        "fail-pb",
        "--input",
        '{"a":1}',
        "--wait",
        "--poll-interval",
        "50",
        "--json",
      ],
      {
        stdout: (s) => {
          stdout += s;
        },
        stderr: (s) => {
          stderr += s;
        },
        env,
        configDir,
        fetch: mockFetch,
      },
    );
    expect(runCode).toBe(1);
    expect(JSON.parse(stdout).status).toBe("failed");
    expect(stderr).toContain("Submitted execution exec-fail");
  });

  it("completes loopback PKCE login, persists 0600 credentials, and revokes on logout", async () => {
    const configDir = await makeTempConfigDir();
    let revokedToken: string | undefined;

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/api/oauth/token")) {
        const body = JSON.parse(String(init?.body)) as Record<string, string>;
        expect(body.grant_type).toBe("authorization_code");
        expect(body.code).toBe("mock-auth-code");
        expect((body.code_verifier ?? "").length).toBeGreaterThanOrEqual(43);
        const tokens: OAuthTokenResponse = {
          tokenType: "Bearer",
          accessToken: "pc_oat_abc",
          refreshToken: "pc_ort_xyz",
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
        return jsonResponse(tokens);
      }
      if (url.endsWith("/api/oauth/revoke")) {
        const body = JSON.parse(String(init?.body)) as { token?: string };
        revokedToken = body.token;
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    let stderr = "";
    let stdout = "";
    const loginPromise = runCli(
      ["login", "--url", "http://127.0.0.1:3001", "--no-open", "--json"],
      {
        stdout: (s) => {
          stdout += s;
        },
        stderr: (s) => {
          stderr += s;
          const match =
            /http:\/\/127\.0\.0\.1:3001\/oauth\/authorize\?[^\s]+/.exec(stderr);
          if (match) {
            const authUrl = new URL(match[0]);
            const redirectUri = authUrl.searchParams.get("redirect_uri") ?? "";
            const state = authUrl.searchParams.get("state") ?? "";
            const callbackUrl = new URL(redirectUri);
            callbackUrl.searchParams.set("code", "mock-auth-code");
            callbackUrl.searchParams.set("state", state);
            void globalThis.fetch(callbackUrl.toString());
          }
        },
        env: {},
        configDir,
        fetch: mockFetch,
        loginTimeoutMs: 5_000,
      },
    );

    const loginCode = await loginPromise;
    expect(loginCode).toBe(0);
    expect(JSON.parse(stdout).tenant.code).toBe("default");

    const fileStats = await stat(credentialsFilePath(configDir));
    expect(fileStats.mode & 0o777).toBe(0o600);

    const store = await loadCredentialsStore(configDir);
    expect(store.profiles["http://127.0.0.1:3001"]?.accessToken).toBe(
      "pc_oat_abc",
    );

    let logoutOut = "";
    const logoutCode = await runCli(["logout", "--json"], {
      stdout: (s) => {
        logoutOut += s;
      },
      stderr: () => {},
      env: {},
      configDir,
      fetch: mockFetch,
    });
    expect(logoutCode).toBe(0);
    expect(revokedToken).toBe("pc_ort_xyz");
    expect(JSON.parse(logoutOut).loggedOut).toBe(true);
  });

  it("persists and reads defaultUrl via config set-url / show", async () => {
    const configDir = await makeTempConfigDir();
    let out = "";
    const setCode = await runCli(
      ["config", "set-url", "https://playcraft.internal/", "--json"],
      {
        stdout: (s) => {
          out += s;
        },
        stderr: () => {},
        env: {},
        configDir,
      },
    );
    expect(setCode).toBe(0);
    expect(JSON.parse(out).defaultUrl).toBe("https://playcraft.internal");

    let showOut = "";
    const showCode = await runCli(["config", "show", "--json"], {
      stdout: (s) => {
        showOut += s;
      },
      stderr: () => {},
      env: {},
      configDir,
    });
    expect(showCode).toBe(0);
    expect(JSON.parse(showOut).defaultUrl).toBe("https://playcraft.internal");
  });

  it("supports executions list/logs and local playbooks pull/push/verify/publish", async () => {
    const configDir = await makeTempConfigDir();
    const workspaceDir = path.join(configDir, "pb-local");
    let pushedCode = "";
    let pushedDiagram: unknown;
    let createdPayload: {
      code?: string;
      name?: string;
      description?: string;
    } | null = null;
    const sampleDiagram = {
      overview: "flowchart LR\n  A[Start] --> B[End]",
      summary: "示例总览",
      details: [],
    };

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/v1/connectors") && method === "POST") {
        const body = JSON.parse(String(init?.body)) as {
          code: string;
          name: string;
          description?: string;
          type?: string;
        };
        return jsonResponse(
          {
            id: "conn-created",
            code: body.code,
            name: body.name,
            description: body.description ?? "",
            type: body.type ?? "http",
            status: "draft",
            activeVersion: null,
            updatedAt: "2026-12-30T00:00:00.000Z",
          },
          201,
        );
      }

      if (url.includes("/api/v1/connectors") && method === "GET") {
        return jsonResponse({
          items: [
            {
              id: "conn-1",
              code: "weather-api",
              name: "Weather API",
              description: "Fetch weather",
              type: "http",
              status: "enabled",
              activeVersion: 1,
              updatedAt: "2026-12-30T00:00:00.000Z",
            },
          ],
          total: 1,
          page: 1,
          pageSize: 20,
        });
      }

      if (url.includes("/api/v1/models") && method === "GET") {
        return jsonResponse({
          groups: [
            {
              providerId: "prov-1",
              providerCode: "openai",
              providerName: "OpenAI",
              models: [
                {
                  providerId: "prov-1",
                  providerCode: "openai",
                  providerName: "OpenAI",
                  protocol: "openai",
                  modelId: "gpt-4o-mini",
                  name: "GPT-4o mini",
                  type: "chat",
                },
              ],
            },
          ],
        });
      }

      if (url.endsWith("/api/v1/playbooks") && method === "POST") {
        createdPayload = JSON.parse(String(init?.body)) as {
          code?: string;
          name?: string;
          description?: string;
        };
        return jsonResponse(
          {
            id: "pb-created",
            code: createdPayload.code,
            name: createdPayload.name,
            description: createdPayload.description ?? "",
            status: "draft",
            activeVersion: null,
            hasDraft: true,
            requirements: "",
            design: {
              inputSchema: { type: "object", properties: {} },
              outputSchema: { type: "object", properties: {} },
              dependencies: { connectors: [], playbooks: [], models: [] },
              diagram: null,
            },
            develop: { code: "" },
            test: { cases: [], report: null },
            stages: {
              requirements: {
                status: "pending",
                hash: null,
                confirmedBy: null,
                confirmedAt: null,
              },
              design: {
                status: "pending",
                hash: null,
                confirmedBy: null,
                confirmedAt: null,
              },
              develop: {
                status: "pending",
                hash: null,
                confirmedBy: null,
                confirmedAt: null,
              },
              test: {
                status: "pending",
                hash: null,
                confirmedBy: null,
                confirmedAt: null,
              },
            },
            updatedAt: "2026-12-30T00:00:00.000Z",
          },
          201,
        );
      }

      if (url.includes("/api/v1/executions?")) {
        return jsonResponse({
          items: [
            {
              id: "exec-1",
              traceId: "trace-1",
              parentExecutionId: null,
              playbookId: "pb-1",
              playbookCode: "demo",
              playbookName: "Demo",
              versionId: "v-1",
              versionNumber: 1,
              source: "api",
              status: "succeeded",
              errorCode: null,
              errorMessage: "",
              executor: null,
              durationMs: 10,
              createdBy: "admin",
              createdAt: "2026-12-30T00:00:00.000Z",
              startedAt: "2026-12-30T00:00:00.000Z",
              finishedAt: "2026-12-30T00:00:00.010Z",
            },
          ],
          total: 1,
          page: 1,
          pageSize: 20,
        });
      }

      if (url.endsWith("/api/v1/executions/exec-1")) {
        return jsonResponse({
          id: "exec-1",
          traceId: "trace-1",
          parentExecutionId: null,
          playbookId: "pb-1",
          playbookCode: "demo",
          playbookName: "Demo",
          versionId: "v-1",
          versionNumber: 1,
          source: "api",
          status: "succeeded",
          errorCode: null,
          errorMessage: "",
          executor: null,
          durationMs: 10,
          createdBy: "admin",
          createdAt: "2026-12-30T00:00:00.000Z",
          startedAt: "2026-12-30T00:00:00.000Z",
          finishedAt: "2026-12-30T00:00:00.010Z",
          input: {},
          output: { ok: true },
          logs: [
            {
              timestamp: "2026-12-30T00:00:00.005Z",
              level: "info",
              message: "step done",
            },
          ],
        });
      }

      if (url.endsWith("/api/v1/playbooks/demo/draft") && method === "GET") {
        return jsonResponse({
          id: "pb-1",
          code: "demo",
          name: "Demo",
          description: "desc",
          status: "published",
          activeVersion: 1,
          hasDraft: false,
          requirements: "# Demo Requirements",
          design: {
            inputSchema: { type: "object", properties: {} },
            outputSchema: { type: "object", properties: {} },
            dependencies: { connectors: [], playbooks: [], models: [] },
            diagram: sampleDiagram,
          },
          develop: {
            code: "export async function execute() { return { v: 1 }; }",
          },
          test: { cases: [], report: null },
          stages: {
            requirements: {
              status: "passed",
              hash: null,
              confirmedBy: null,
              confirmedAt: null,
            },
            design: {
              status: "passed",
              hash: null,
              confirmedBy: null,
              confirmedAt: null,
            },
            develop: {
              status: "passed",
              hash: null,
              confirmedBy: null,
              confirmedAt: null,
            },
            test: {
              status: "passed",
              hash: null,
              confirmedBy: null,
              confirmedAt: null,
            },
          },
          updatedAt: "2026-12-30T00:00:00.000Z",
        });
      }

      if (url.endsWith("/api/v1/playbooks/demo/draft") && method === "PATCH") {
        const body = JSON.parse(String(init?.body)) as {
          design?: { diagram?: unknown };
          develop?: { code?: string };
        };
        pushedCode = body.develop?.code ?? "";
        pushedDiagram = body.design?.diagram;
        return jsonResponse({
          id: "pb-1",
          code: "demo",
          name: "Demo",
          description: "desc",
          status: "published",
          activeVersion: 1,
          hasDraft: true,
          requirements: "# Demo Requirements",
          design: {
            inputSchema: { type: "object", properties: {} },
            outputSchema: { type: "object", properties: {} },
            dependencies: { connectors: [], playbooks: [], models: [] },
            diagram: sampleDiagram,
          },
          develop: { code: pushedCode },
          test: { cases: [], report: null },
          stages: {
            requirements: {
              status: "pending",
              hash: null,
              confirmedBy: null,
              confirmedAt: null,
            },
            design: {
              status: "pending",
              hash: null,
              confirmedBy: null,
              confirmedAt: null,
            },
            develop: {
              status: "pending",
              hash: null,
              confirmedBy: null,
              confirmedAt: null,
            },
            test: {
              status: "pending",
              hash: null,
              confirmedBy: null,
              confirmedAt: null,
            },
          },
          updatedAt: "2026-12-30T00:01:00.000Z",
        });
      }

      if (url.endsWith("/api/v1/playbooks/demo/test")) {
        return jsonResponse({
          ok: true,
          staticCheck: { ok: true, issues: [] },
          testResults: [],
          logs: [],
          ranAt: "2026-12-30T00:01:30.000Z",
          ranBy: "admin",
        });
      }

      if (url.endsWith("/api/v1/playbooks/demo/publish")) {
        return jsonResponse({
          id: "pb-1",
          code: "demo",
          name: "Demo",
          description: "desc",
          activeVersion: 2,
          activeVersionId: "v-2",
          inputSchema: { type: "object", properties: {} },
          outputSchema: { type: "object", properties: {} },
          updatedAt: "2026-12-30T00:02:00.000Z",
        });
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    };

    const env = {
      PLAYCRAFT_URL: "http://127.0.0.1:3001",
      PLAYCRAFT_API_KEY: "pc_sk_mock",
    };

    let out = "";
    expect(
      await runCli(
        [
          "executions",
          "list",
          "--playbook",
          "demo",
          "--status",
          "succeeded",
          "--json",
        ],
        {
          stdout: (s) => {
            out += s;
          },
          stderr: () => {},
          env,
          configDir,
          fetch: mockFetch,
        },
      ),
    ).toBe(0);
    expect(JSON.parse(out).total).toBe(1);

    out = "";
    expect(
      await runCli(["executions", "logs", "exec-1", "--json"], {
        stdout: (s) => {
          out += s;
        },
        stderr: () => {},
        env,
        configDir,
        fetch: mockFetch,
      }),
    ).toBe(0);
    expect(JSON.parse(out).logs[0].message).toBe("step done");

    out = "";
    expect(
      await runCli(
        ["playbooks", "pull", "demo", "--dir", workspaceDir, "--json"],
        {
          stdout: (s) => {
            out += s;
          },
          stderr: () => {},
          env,
          configDir,
          fetch: mockFetch,
        },
      ),
    ).toBe(0);
    expect(JSON.parse(out).code).toBe("demo");

    out = "";
    expect(
      await runCli(["playbooks", "test", "--dir", workspaceDir, "--json"], {
        stdout: (s) => {
          out += s;
        },
        stderr: () => {},
        env,
        configDir,
        fetch: mockFetch,
      }),
    ).toBe(0);
    expect(JSON.parse(out).ok).toBe(true);

    out = "";
    expect(
      await runCli(
        [
          "playbooks",
          "publish",
          "--dir",
          workspaceDir,
          "--changelog",
          "v2",
          "--json",
        ],
        {
          stdout: (s) => {
            out += s;
          },
          stderr: () => {},
          env,
          configDir,
          fetch: mockFetch,
        },
      ),
    ).toBe(0);
    expect(pushedCode).toContain("export async function execute");
    expect(pushedDiagram).toEqual(sampleDiagram);
    expect(JSON.parse(out).activeVersion).toBe(2);

    const createdDir = path.join(configDir, "created-ws");
    out = "";
    expect(
      await runCli(
        [
          "playbooks",
          "create",
          "new-demo",
          "--name",
          "New Demo",
          "--description",
          "Created via CLI",
          "--dir",
          createdDir,
          "--json",
        ],
        {
          stdout: (s) => {
            out += s;
          },
          stderr: () => {},
          env,
          configDir,
          fetch: mockFetch,
        },
      ),
    ).toBe(0);
    expect(createdPayload).toEqual({
      code: "new-demo",
      name: "New Demo",
      description: "Created via CLI",
    });
    const createResult = JSON.parse(out);
    expect(createResult.code).toBe("new-demo");
    expect(createResult.files).toHaveLength(3);

    out = "";
    expect(
      await runCli(["connectors", "list", "--json"], {
        stdout: (s) => {
          out += s;
        },
        stderr: () => {},
        env,
        configDir,
        fetch: mockFetch,
      }),
    ).toBe(0);
    expect(JSON.parse(out).items[0].code).toBe("weather-api");

    out = "";
    expect(
      await runCli(
        [
          "connectors",
          "create",
          "new-conn",
          "--name",
          "New Connector",
          "--description",
          "Created via CLI",
          "--json",
        ],
        {
          stdout: (s) => {
            out += s;
          },
          stderr: () => {},
          env,
          configDir,
          fetch: mockFetch,
        },
      ),
    ).toBe(0);
    expect(JSON.parse(out).code).toBe("new-conn");
    expect(JSON.parse(out).status).toBe("draft");

    out = "";
    expect(
      await runCli(["models", "list", "--json"], {
        stdout: (s) => {
          out += s;
        },
        stderr: () => {},
        env,
        configDir,
        fetch: mockFetch,
      }),
    ).toBe(0);
    expect(JSON.parse(out).groups[0].providerCode).toBe("openai");
  });

  it("prints descriptive top-level and per-command help for --help", async () => {
    let topHelp = "";
    expect(
      await runCli(["--help"], {
        stdout: (s) => {
          topHelp += s;
        },
        stderr: () => {},
      }),
    ).toBe(0);
    expect(topHelp).toContain("Sign in via browser OAuth 2.0 PKCE");
    expect(topHelp).toContain("Create a new playbook draft (requires --name)");
    expect(topHelp).toContain(
      "Pull code, REQUIREMENTS.md, and manifest into local files",
    );

    let runHelp = "";
    expect(
      await runCli(["run", "--help"], {
        stdout: (s) => {
          runHelp += s;
        },
        stderr: () => {},
      }),
    ).toBe(0);
    expect(runHelp).toContain("Submit a published playbook execution");
    expect(runHelp).toContain("--wait");
  });
});
