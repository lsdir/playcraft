import { type Page, expect } from "@playwright/test";
import {
  E2E_ADMIN_INITIAL_PASSWORD,
  E2E_ADMIN_PASSWORD,
  E2E_ADMIN_USERNAME,
} from "./constants.ts";

/**
 * Logs in via the real browser login UI. If the freshly bootstrapped admin
 * is redirected to `/change-password`, completes the forced password update.
 */
export async function loginAsAdmin(
  page: Page,
  options: { initialPassword?: boolean } = {},
): Promise<void> {
  await page.goto("/login");

  await page.locator("#username").fill(E2E_ADMIN_USERNAME);
  await page
    .locator("#password")
    .fill(
      options.initialPassword ? E2E_ADMIN_INITIAL_PASSWORD : E2E_ADMIN_PASSWORD,
    );
  const loginResPromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/auth/login") &&
      res.request().method() === "POST",
  );
  await page.getByRole("button", { name: /登\s*录/ }).click();
  expect((await loginResPromise).ok()).toBe(true);

  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 15_000,
  });

  if (page.url().includes("/change-password")) {
    await page.locator("#currentPassword").fill(E2E_ADMIN_INITIAL_PASSWORD);
    await page.locator("#newPassword").fill(E2E_ADMIN_PASSWORD);
    const confirmInput = page.locator("#confirmPassword");
    if ((await confirmInput.count()) > 0) {
      await confirmInput.fill(E2E_ADMIN_PASSWORD);
    }
    const changeResPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/auth/change-password") &&
        res.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: /提\s*交|确\s*认|保\s*存|修\s*改/ })
      .first()
      .click();
    const changeRes = await changeResPromise;
    expect(changeRes.ok()).toBe(true);
    await page.waitForURL(
      (url) => !url.pathname.startsWith("/change-password"),
      { timeout: 15_000 },
    );
  }

  await expect(page).not.toHaveURL(/\/(login|change-password)/);
}
