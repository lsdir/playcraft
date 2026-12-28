import { expect, test } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth.ts";
import { E2E_MOCK_LLM_URL } from "./helpers/constants.ts";

test.describe("model providers", () => {
  test("allows editing code on create, locks code on edit, removes executeModel default, and tests connectivity", async ({
    page,
  }) => {
    await loginAsAdmin(page);
    await page.goto("/ai/model-providers");

    // Verify default models modal only exposes generateModel (no executeModel).
    await page.getByRole("button", { name: "默认模型" }).click();
    const defaultsModal = page.getByRole("dialog");
    await expect(defaultsModal.getByText("默认生成模型")).toBeVisible();
    await expect(defaultsModal.getByText("默认执行模型")).toHaveCount(0);
    await defaultsModal.getByRole("button", { name: /取\s*消/ }).click();
    await expect(defaultsModal).toBeHidden();

    // Create provider using custom preset — code input must be enabled.
    await page.getByRole("button", { name: /新建供应商|添加供应商/ }).click();
    const createModal = page.getByRole("dialog");
    await createModal.getByRole("button", { name: "自定义" }).click();
    const codeInput = createModal.locator("#code");
    await expect(codeInput).toBeEnabled();
    await codeInput.fill("mock-openai");
    await createModal.locator("#name").fill("Mock OpenAI");
    await createModal.locator("#baseUrl").fill(E2E_MOCK_LLM_URL);
    await createModal.locator("#apiKey").fill("sk-e2e-mock-key");
    await createModal.getByRole("button", { name: /确\s*定/ }).click();

    await expect(createModal).toBeHidden();
    const row = page.locator("tr", { hasText: "Mock OpenAI" });
    await expect(row).toBeVisible();
    await expect(row.getByText("mock-openai")).toBeVisible();

    // Edit modal must show code as readonly/disabled.
    await row.getByRole("button", { name: /更多/ }).click();
    await page.getByRole("menuitem", { name: "编辑" }).click();
    const editModal = page.getByRole("dialog");
    await expect(editModal.locator("#code")).toBeDisabled();
    await expect(editModal.locator("#code")).toHaveValue("mock-openai");
    await editModal.getByRole("button", { name: /取\s*消/ }).click();

    // Test model connectivity through the real API -> mock OpenAI server.
    const providersRes = await page.request.get(
      "/api/admin/model-providers?page=1&pageSize=20",
    );
    expect(providersRes.ok()).toBe(true);
    const providersBody = (await providersRes.json()) as {
      items: Array<{ id: string; code: string }>;
    };
    const mockProvider = providersBody.items.find(
      (p) => p.code === "mock-openai",
    );
    expect(mockProvider).toBeTruthy();

    const testRes = await page.request.post(
      `/api/admin/model-providers/${mockProvider?.id}/test`,
      { data: { modelId: "mock-chat" } },
    );
    expect(testRes.ok()).toBe(true);
    const testBody = (await testRes.json()) as { ok: boolean; message: string };
    expect(testBody.ok).toBe(true);
    expect(testBody.message).toContain("OK");
  });
});
