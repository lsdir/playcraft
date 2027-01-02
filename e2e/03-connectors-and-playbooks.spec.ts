import { expect, test } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth.ts";
import { E2E_MOCK_CONNECTOR_URL } from "./helpers/constants.ts";

test.describe("connectors, playbook chaining, ctx.model, and @ mentions", () => {
  test("chains connector + child playbook + model calls and verifies @ mention UX", async ({
    page,
  }) => {
    await loginAsAdmin(page);

    // 1. Lookup the mock-openai provider created in 02-models.spec.ts.
    const providersRes = await page.request.get(
      "/api/admin/model-providers?page=1&pageSize=20",
    );
    const providersBody = (await providersRes.json()) as {
      items: Array<{ id: string; code: string; name: string }>;
    };
    const mockProvider = providersBody.items.find(
      (p) => p.code === "mock-openai",
    );
    expect(mockProvider).toBeTruthy();

    // 2. Create & publish HTTP connector pointing at mock connector server.
    const createConnRes = await page.request.post("/api/connectors", {
      data: {
        code: "mock-status",
        name: "Mock 状态接口",
        description: "E2E 本地状态检查接口",
        type: "http",
      },
    });
    expect(createConnRes.status()).toBe(201);
    const connector = (await createConnRes.json()) as { id: string };

    const updateConnRes = await page.request.patch(
      `/api/connectors/${connector.id}`,
      {
        data: {
          draft: {
            config: {
              method: "GET",
              url: `${E2E_MOCK_CONNECTOR_URL}/status?target={{target}}`,
              headers: [],
              query: [],
              bodyType: "none",
              body: "",
              timeoutMs: 5000,
            },
            schemas: {
              input: {
                type: "object",
                properties: { target: { type: "string" } },
                required: ["target"],
              },
              output: {
                type: "json",
                schema: {
                  type: "object",
                  properties: {
                    ok: { type: "boolean" },
                    target: { type: "string" },
                    region: { type: "string" },
                  },
                },
              },
            },
          },
        },
      },
    );
    expect(updateConnRes.ok()).toBe(true);

    const pubConnRes = await page.request.post(
      `/api/connectors/${connector.id}/publish`,
      { data: { changelog: "v1" } },
    );
    expect(pubConnRes.ok()).toBe(true);
    const pubConnector = (await pubConnRes.json()) as {
      id: string;
      activeVersionId: string;
      activeVersion: number;
    };

    // 3. Create & publish child playbook `child-echo`.
    const createChildRes = await page.request.post("/api/playbooks", {
      data: { code: "child-echo", name: "子剧本回声" },
    });
    expect(createChildRes.status()).toBe(201);
    const child = (await createChildRes.json()) as { id: string };

    const patchChildRes = await page.request.patch(
      `/api/playbooks/${child.id}/draft`,
      {
        data: {
          develop: {
            code: `export async function execute(input: { target: string }) {
  return { echoed: input.target, fromChild: true };
}`,
          },
          design: {
            inputSchema: {
              type: "object",
              properties: { target: { type: "string" } },
              required: ["target"],
            },
            outputSchema: {
              type: "object",
              properties: {
                echoed: { type: "string" },
                fromChild: { type: "boolean" },
              },
            },
          },
        },
      },
    );
    expect(patchChildRes.ok()).toBe(true);
    for (const stage of ["requirements", "design", "develop"] as const) {
      expect(
        (
          await page.request.post(
            `/api/playbooks/${child.id}/stages/${stage}/confirm`,
          )
        ).ok(),
      ).toBe(true);
    }
    expect(
      (
        await page.request.post(`/api/playbooks/${child.id}/test`, { data: {} })
      ).ok(),
    ).toBe(true);
    const pubChildRes = await page.request.post(
      `/api/playbooks/${child.id}/publish`,
      { data: { changelog: "v1" } },
    );
    expect(pubChildRes.ok()).toBe(true);
    const pubChild = (await pubChildRes.json()) as {
      id: string;
      activeVersionId: string;
      activeVersion: number;
    };

    // 4. Create parent playbook combining connector + child playbook + model.
    const createParentRes = await page.request.post("/api/playbooks", {
      data: { code: "e2e-orchestrator", name: "E2E 全链路编排" },
    });
    expect(createParentRes.status()).toBe(201);
    const parent = (await createParentRes.json()) as { id: string };

    const modelRef = "mock-chat@mock-openai";
    const patchParentRes = await page.request.patch(
      `/api/playbooks/${parent.id}/draft`,
      {
        data: {
          requirements: "调用连接器、子剧本与模型并返回汇总结果。",
          design: {
            inputSchema: {
              type: "object",
              properties: {
                target: { type: "string" },
                ticket: { type: "string" },
              },
              required: ["target", "ticket"],
            },
            outputSchema: {
              type: "object",
              properties: {
                region: { type: "string" },
                echoed: { type: "string" },
                summary: { type: "string" },
                category: { type: "string" },
                urgent: { type: "boolean" },
              },
            },
            dependencies: {
              connectors: [
                {
                  alias: "mock-status",
                  connectorId: pubConnector.id,
                  connectorVersionId: pubConnector.activeVersionId,
                },
              ],
              playbooks: [
                {
                  alias: "child-echo",
                  playbookId: pubChild.id,
                  playbookVersionId: pubChild.activeVersionId,
                },
              ],
              models: [
                {
                  alias: modelRef,
                  providerId: mockProvider?.id,
                  modelId: "mock-chat",
                },
              ],
            },
          },
          develop: {
            code: `export async function execute(input: { target: string; ticket: string }, ctx: any) {
  const connRes = await ctx.connector("mock-status").call({ target: input.target });
  const childRes = await ctx.playbook("child-echo").call({ target: input.target });
  const plain = await ctx.model("${modelRef}").chat({ prompt: input.ticket });
  const structured = await ctx.model("${modelRef}").chat({
    prompt: "JSON Schema classify: " + input.ticket,
    outputSchema: {
      type: "object",
      properties: {
        category: { type: "string" },
        urgent: { type: "boolean" },
      },
      required: ["category", "urgent"],
    },
  });
  return {
    region: connRes.region,
    echoed: childRes.echoed,
    summary: plain.text,
    category: structured.object.category,
    urgent: structured.object.urgent,
  };
}`,
          },
        },
      },
    );
    expect(patchParentRes.ok()).toBe(true);

    // 5. Open editor Design step: verify ModelBindingsCard displays enriched fields & NO executeModel dropdown.
    await page.goto(`/workspace/playbooks/edit?id=${parent.id}&step=design`);
    await expect(page.getByText("模型依赖")).toBeVisible();
    await expect(page.getByText("mock-chat@mock-openai")).toBeVisible();
    await expect(page.getByText("Mock OpenAI")).toBeVisible();
    await expect(page.getByText("mock-openai", { exact: true })).toBeVisible();

    // 6. Verify AI sidebar @ mention UX: no bottom-left @ button, clear placeholder, all 3 groups & keyboard scroll.
    const composer = page.locator('[contenteditable="true"]').last();
    await expect(composer).toBeVisible();
    await expect(page.locator("button", { hasText: /^@$/ })).toHaveCount(0);
    await expect(
      page.getByText(/输入 @ 引用连接器、剧本或模型.*Enter 发送.*换行/),
    ).toBeVisible();
    await composer.click();
    await page.keyboard.type("@");
    await expect(
      page.getByRole("button", { name: /Mock 状态接口/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /子剧本回声/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /mock-chat.*mock-openai/ }),
    ).toBeVisible();

    // Move selection down to the model option with ArrowDown and insert via Enter.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    const mentionChip = composer.locator("[data-mention-json]");
    await expect(mentionChip).toHaveCount(1);
    const mentionPayload = JSON.parse(
      (await mentionChip.getAttribute("data-mention-json")) ?? "{}",
    ) as { kind?: string; code?: string };
    expect(mentionPayload).toMatchObject({
      kind: "model",
      code: modelRef,
    });

    // 7. Confirm stages, run test (0 cases = compile-only pass), publish parent playbook via API, and verify enriched models.
    for (const stage of ["requirements", "design", "develop"] as const) {
      expect(
        (
          await page.request.post(
            `/api/playbooks/${parent.id}/stages/${stage}/confirm`,
          )
        ).ok(),
      ).toBe(true);
    }
    expect(
      (
        await page.request.post(`/api/playbooks/${parent.id}/test`, {
          data: {},
        })
      ).ok(),
    ).toBe(true);
    const pubParentRes = await page.request.post(
      `/api/playbooks/${parent.id}/publish`,
      { data: { changelog: "v1" } },
    );
    expect(pubParentRes.ok()).toBe(true);
    const pubParent = (await pubParentRes.json()) as {
      id: string;
      design: {
        dependencies: {
          models: Array<{
            alias: string;
            providerCode?: string;
            providerName?: string;
            modelName?: string;
          }>;
        };
      };
    };
    expect(pubParent.design.dependencies.models).toEqual([
      expect.objectContaining({
        alias: modelRef,
        providerCode: "mock-openai",
        providerName: "Mock OpenAI",
        modelName: "mock-chat",
      }),
    ]);

    // 8. Run trial test from the real PlaybookDetailPage UI.
    await page.goto(`/workspace/playbooks/detail?id=${parent.id}`);
    await page.getByRole("button", { name: "试运行" }).first().click();
    const drawer = page.locator(".ant-drawer-open");
    await expect(drawer).toBeVisible();

    const runResPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/playbooks/${parent.id}/invoke`) &&
        res.request().method() === "POST",
    );
    const inputs = drawer.getByRole("textbox");
    await inputs.nth(0).fill("edge-api");
    await inputs.nth(1).fill("urgent billing issue");
    await drawer.locator("button.ant-btn-primary", { hasText: "运行" }).click();
    const runRes = await runResPromise;
    expect(runRes.status()).toBe(202);
    const accepted = (await runRes.json()) as {
      executionId: string;
      traceId: string;
      status: string;
    };
    expect(accepted.executionId).toBeTruthy();
    expect(accepted.traceId).toBeTruthy();
    expect(accepted.status).toBe("pending");

    const finalRes = await page.waitForResponse(
      async (res) => {
        if (
          !res
            .url()
            .includes(
              `/api/playbooks/${parent.id}/executions/${accepted.executionId}`,
            ) ||
          res.request().method() !== "GET" ||
          !res.ok()
        ) {
          return false;
        }
        const body = (await res.json().catch(() => null)) as {
          status?: string;
        } | null;
        return (
          body?.status === "succeeded" ||
          body?.status === "failed" ||
          body?.status === "cancelled"
        );
      },
      { timeout: 30_000 },
    );
    const runBody = (await finalRes.json()) as {
      status: string;
      traceId: string;
      output: Record<string, unknown>;
      logs: Array<{ message: string }>;
    };
    expect(runBody.status).toBe("succeeded");
    expect(runBody.output).toEqual({
      region: "local-e2e",
      echoed: "edge-api",
      summary: "mock-summary: billing urgent ticket",
      category: "billing",
      urgent: true,
    });
    expect(
      runBody.logs.some((l) =>
        l.message.includes("调用模型 mock-chat@mock-openai 成功"),
      ),
    ).toBe(true);
    expect(runBody.traceId).toBe(accepted.traceId);
    await drawer.getByRole("button", { name: "运行日志" }).click();
    await expect(drawer.getByText(/Trace ID/)).toBeVisible();
    await expect(
      drawer.getByText(/调用模型 mock-chat@mock-openai 成功/),
    ).toHaveCount(2);
  });
});
