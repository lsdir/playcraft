import { expect, test } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth.ts";

test.describe("app credentials and async external Open API", () => {
  test("creates credential via UI, enforces playbook grants and RPS limit on async /api/v1/* endpoints, and logs calls", async ({
    page,
  }) => {
    await loginAsAdmin(page);

    // Ensure published child playbook exists (child-echo from spec 03).
    const listRes = await page.request.get(
      "/api/playbooks?keyword=child-echo&page=1&pageSize=10",
    );
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string; code: string; name: string }>;
    };
    const childPb = listBody.items.find((p) => p.code === "child-echo");
    expect(childPb).toBeTruthy();

    // Navigate to App Credentials under Organization & Access.
    await page.goto("/access/app-credentials");
    await expect(
      page.getByRole("button", { name: /新建应用凭证/ }),
    ).toBeVisible();

    // Create a credential authorized ONLY for child-echo with RPS limit = 1.
    await page.getByRole("button", { name: /新建应用凭证/ }).click();
    const createModal = page.locator(".ant-modal-content").last();
    await expect(createModal).toBeVisible();
    await createModal
      .getByPlaceholder(/输入应用凭证名称/)
      .fill("E2E 外部调用凭证");
    await createModal.getByPlaceholder(/留空表示不限/).fill("1");

    // Select authorized playbook: child-echo
    await createModal.locator(".ant-select-selector").first().click();
    const dropdown = page.locator(".ant-select-dropdown:visible").last();
    await dropdown
      .getByText(/子剧本回声/)
      .first()
      .click();
    await createModal.getByPlaceholder(/输入应用凭证名称/).click();
    await createModal.getByRole("button", { name: /确\s*定/ }).click();

    // One-time secret key modal appears with pc_sk_... key and async /executions curl example.
    const secretModal = page.locator(".ant-modal-content").last();
    await expect(secretModal.getByText(/pc_sk_/).first()).toBeVisible();
    await expect(secretModal.getByText(/\/executions/).first()).toBeVisible();
    const secretText = await secretModal
      .getByText(/^pc_sk_/)
      .first()
      .innerText();
    const keyMatch = /pc_sk_[A-Za-z0-9_-]+/.exec(secretText);
    expect(keyMatch).toBeTruthy();
    const apiKey = keyMatch?.[0] ?? "";

    await secretModal.getByRole("button", { name: /已保存/ }).click();

    // 1. Authorized playbook async submission succeeds (202 Accepted)
    const submitRes = await page.request.post(
      "/api/v1/playbooks/child-echo/executions",
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        data: { input: { target: "hello-external" } },
      },
    );
    expect(submitRes.status()).toBe(202);
    const accepted = (await submitRes.json()) as {
      executionId: string;
      status: string;
      traceId: string;
    };
    expect(accepted.executionId).toBeTruthy();

    // 2. Immediate burst triggers RPS limit (429)
    const limitedRes = await page.request.post(
      "/api/v1/playbooks/child-echo/executions",
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        data: { input: { target: "burst" } },
      },
    );
    expect(limitedRes.status()).toBe(429);

    // 3. Poll execution detail until succeeded (respecting 1 RPS limit)
    interface ExternalPollDetail {
      status: string;
      output: { echoed?: string; fromChild?: boolean } | null;
      executor: unknown;
      logs: unknown[];
    }
    let finalDetail: ExternalPollDetail | null = null;
    for (let i = 0; i < 15; i++) {
      await page.waitForTimeout(1_100);
      const pollRes = await page.request.get(
        `/api/v1/executions/${accepted.executionId}`,
        { headers: { Authorization: `Bearer ${apiKey}` } },
      );
      expect(pollRes.status()).toBe(200);
      finalDetail = (await pollRes.json()) as ExternalPollDetail;
      if (
        finalDetail &&
        ["succeeded", "failed", "cancelled"].includes(finalDetail.status)
      ) {
        break;
      }
    }
    expect(finalDetail?.status).toBe("succeeded");
    expect(finalDetail?.output?.echoed).toBe("hello-external");
    expect(finalDetail?.output?.fromChild).toBe(true);
    expect(finalDetail?.executor).toBeNull();
    expect(finalDetail?.logs).toEqual([]);

    // 4. Unauthorized playbook -> 403
    await page.waitForTimeout(1_100);
    const forbiddenRes = await page.request.post(
      "/api/v1/playbooks/e2e-orchestrator/executions",
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        data: { input: {} },
      },
    );
    expect(forbiddenRes.status()).toBe(403);

    // Verify Call Logs drawer displays the recorded calls.
    const credRow = page.locator("tr", { hasText: "E2E 外部调用凭证" }).first();
    await expect(credRow).toBeVisible();
    await credRow.getByRole("button", { name: "调用日志" }).click();
    const drawer = page.locator(".ant-drawer-open");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText("child-echo").first()).toBeVisible();
    await expect(drawer.getByText("429").first()).toBeVisible();
    await expect(drawer.getByText("403").first()).toBeVisible();
  });
});
