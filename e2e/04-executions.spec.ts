import { expect, test } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth.ts";

test.describe("playbook executions audit", () => {
  test("auto-expands URL filters without floating tags, shows call chain tree, and supports context filter", async ({
    page,
  }) => {
    await loginAsAdmin(page);

    // Lookup the parent playbook created in 03-connectors-and-playbooks.spec.ts.
    const listRes = await page.request.get(
      "/api/playbooks?keyword=e2e-orchestrator&page=1&pageSize=10",
    );
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string; code: string }>;
    };
    const parent = listBody.items.find((p) => p.code === "e2e-orchestrator");
    expect(parent).toBeTruthy();

    // Navigate with collapsed filter `playbookId` in URL.
    await page.goto(`/workspace/executions?playbookId=${parent?.id}`);

    // Collapsed search panel must auto-expand and echo playbookId into the form input.
    const playbookIdInput = page.locator("#playbookId");
    await expect(playbookIdInput).toBeVisible();
    await expect(playbookIdInput).toHaveValue(parent?.id ?? "");

    // Must NOT render floating Trace ID / playbookId tags above the table.
    await expect(page.getByText(/Trace ID:\s*[a-f0-9-]+/)).toHaveCount(0);

    // Open execution detail drawer for the parent invocation.
    const parentRow = page.locator("tr", { hasText: "E2E 全链路编排" }).first();
    await expect(parentRow).toBeVisible();
    await parentRow.getByRole("button", { name: "查看" }).click();

    const drawer = page.locator(".ant-drawer-open");
    await expect(drawer).toBeVisible();
    // Both parent and child playbooks appear in the call-chain tree.
    await expect(drawer.getByText("E2E 全链路编排").first()).toBeVisible();
    await expect(drawer.getByText("子剧本回声").first()).toBeVisible();
    await expect(
      drawer.getByText(/调用模型 mock-chat@mock-openai 成功/),
    ).toHaveCount(2);
    // No transient error alert inside the drawer.
    await expect(drawer.locator(".ant-alert-error")).toHaveCount(0);

    // Click "查看上下文" -> closes drawer and filters table by traceId in search bar.
    await drawer.getByRole("button", { name: "查看上下文" }).click();
    await expect(page).toHaveURL(/traceId=/);
    await expect(page.locator("#traceId")).toBeVisible();
    await expect(page.locator("#traceId")).not.toHaveValue("");
    await expect(page.getByText("E2E 全链路编排").first()).toBeVisible();
    await expect(page.getByText("子剧本回声").first()).toBeVisible();

    // Check date-range presets exist.
    await page.locator("#dateRange").first().click();
    for (const preset of [
      "今天",
      "昨天",
      "最近三天",
      "最近一周",
      "最近一个月",
    ]) {
      await expect(page.getByRole("button", { name: preset })).toBeVisible();
    }
  });
});
