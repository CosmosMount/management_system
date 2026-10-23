// @playwright-project ui
import { expect, test } from "@playwright/test";
import { ensureFallbackAdminFixture, expectHealthyPage, loginAsAdminUser } from "./helpers/functional-fixtures";

test("业务轮询复用服务端初值，隐藏或离线时暂停，恢复后立即检查", async ({ context, page, baseURL }) => {
  await ensureFallbackAdminFixture();
  await loginAsAdminUser(context, baseURL);
  const initial = await context.request.get("/api/live-version?scope=procurement-dashboard");
  expect(initial.headers()["server-timing"]).toMatch(/^auth;dur=\d+(?:\.\d+)?, authorization;dur=\d+(?:\.\d+)?, version;dur=\d+(?:\.\d+)?, total;dur=\d+(?:\.\d+)?$/);
  const { version } = await initial.json() as { version: string };
  await page.clock.install({ time: Date.now() });
  let calls = 0;
  await page.route("**/api/live-version?*", (route) => {
    calls += 1;
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ version }) });
  });
  await page.goto("/procurement/summary");
  await expect(page.getByRole("heading", { name: "明细汇总" })).toBeVisible();
  // The heading is server-rendered. Exercise a client control before advancing
  // time so the subscription effect is known to have hydrated.
  await page.getByRole("button", { name: "导出该车组 BOM" }).click();
  await expect(page.locator("#procurement-summary-team")).toHaveAttribute("aria-invalid", "true");
  await page.getByRole("heading", { name: "明细汇总" }).click();
  expect(calls).toBe(0);
  await page.clock.fastForward(10_001);
  await expect.poll(() => calls).toBe(1);
  await page.evaluate(() => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }));
  await page.clock.fastForward(60_000);
  expect(calls).toBe(1);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => calls).toBe(2);
  await page.evaluate(() => Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }));
  await page.clock.fastForward(20_000);
  expect(calls).toBe(2);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    window.dispatchEvent(new Event("online"));
  });
  await expect.poll(() => calls).toBe(3);
  await expectHealthyPage(page);
});
