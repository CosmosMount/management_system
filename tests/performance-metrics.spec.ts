// @playwright-project ui
import { expect, test } from "@playwright/test";
import { expectHealthyPage } from "./helpers/functional-fixtures";

test("性能采集端点精确公开、同源校验且默认关闭不影响匿名页面", async ({ page, request, baseURL }) => {
  const observed: string[] = [];
  page.on("request", (entry) => {
    if (new URL(entry.url()).pathname === "/api/performance") observed.push(entry.method());
  });
  await page.goto("/login?callbackUrl=%2Fprivate-object");
  await expectHealthyPage(page);
  const disabled = await request.post("/api/performance", {
    headers: { origin: baseURL! },
    data: { name: "LCP", value: 1000, route: "/login", device: "wide", network: "unknown", version: "2026.10.23.1" },
  });
  expect(disabled.status()).toBe(204);
  expect(disabled.headers()["cache-control"]).toContain("no-store");
  expect(disabled.headers()["set-cookie"]).toBeUndefined();
  const denied = await request.post("/api/performance", { headers: { origin: "https://untrusted.example" }, data: {} });
  expect(denied.status()).toBe(403);
  const read = await request.get("/api/performance");
  expect(read.status()).toBe(405);
  const adjacent = await request.post("/api/performance/private", { maxRedirects: 0, data: {} });
  expect(adjacent.status()).toBe(307);
  expect(adjacent.headers().location).toContain("/login");
  // Only document the default-off behavior when no explicit opt-in was passed
  // to the controlled runner; opt-in acceptance uses the same endpoint checks.
  if (!process.env.PERFORMANCE_SAMPLE_RATE || process.env.PERFORMANCE_SAMPLE_RATE === "0") expect(observed).toEqual([]);
});

test("显式开启采样后浏览器只发送脱敏Web Vitals且省略Cookie和Referer", async ({ page, context, baseURL }) => {
  test.skip(process.env.PERFORMANCE_SAMPLE_RATE !== "1", "使用 PERFORMANCE_SAMPLE_RATE=1 通过官方 runner 验证开启分支");
  await context.addCookies([{ name: "performance-private-cookie", value: "must-not-be-sent", url: baseURL! }]);
  const reports: Array<{ payload: Record<string, unknown>; headers: Record<string, string> }> = [];
  page.on("request", (entry) => {
    if (new URL(entry.url()).pathname === "/api/performance") {
      reports.push({ payload: entry.postDataJSON() as Record<string, unknown>, headers: entry.headers() });
    }
  });
  await page.goto("/login?callbackUrl=%2Fprivate-business-id#private-anchor");
  await expect.poll(() => reports.length).toBeGreaterThan(0);
  for (const report of reports) {
    expect(Object.keys(report.payload).sort()).toEqual(["device", "name", "network", "route", "value", "version"]);
    expect(report.payload.route).toBe("/login");
    expect(["LCP", "CLS", "INP", "FCP", "TTFB"]).toContain(report.payload.name);
    expect(typeof report.payload.value).toBe("number");
    expect(report.payload.version).toMatch(/^\d{4}\.\d{2}\.\d{2}\.\d+$/);
    expect(report.headers.cookie).toBeUndefined();
    expect(report.headers.referer ?? "").toBe("");
    expect(JSON.stringify(report.payload)).not.toContain("private");
  }
  const names = reports.map((report) => report.payload.name);
  expect(new Set(names).size).toBe(names.length);
  await expectHealthyPage(page);
});
