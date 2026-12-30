import { expect, test } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth.ts";

test.describe("auth and tenants", () => {
  test("rotates initial admin password, rejects bad credentials, and creates a tenant", async ({
    page,
  }) => {
    await loginAsAdmin(page, { initialPassword: true });

    // Log out via a fresh context to verify wrong password stays on /login.
    const badCtx = await page.context().browser()?.newContext();
    if (badCtx) {
      const badPage = await badCtx.newPage();
      await badPage.goto("/login");
      await badPage.locator("#username").fill("admin");
      await badPage.locator("#password").fill("wrong-password-123");
      const badLoginResPromise = badPage.waitForResponse(
        (res) =>
          res.url().includes("/api/auth/login") &&
          res.request().method() === "POST",
      );
      await badPage.getByRole("button", { name: /登\s*录/ }).click();
      const badLoginRes = await badLoginResPromise;
      expect(badLoginRes.status()).toBe(401);
      await expect(badPage).toHaveURL(/\/login/);
      await badCtx.close();
    }

    // Create a new tenant through the admin UI.
    await page.goto("/access/tenants");
    await expect(page.getByText("default")).toBeVisible();

    const createBtn = page
      .getByRole("button", { name: /新建租户|新增/ })
      .first();
    await createBtn.click();
    const modal = page.getByRole("dialog");
    await expect(modal).toBeVisible();
    await modal.locator("#code").fill("e2e-acme");
    await modal.locator("#name").fill("E2E Acme");
    await modal
      .getByRole("button", { name: /确\s*定|保\s*存|创\s*建/ })
      .click();

    await expect(modal).toBeHidden();
    await expect(page.getByText("e2e-acme")).toBeVisible();
    await expect(page.getByText("E2E Acme")).toBeVisible();
  });
});
