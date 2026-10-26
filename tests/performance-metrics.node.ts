import assert from "node:assert/strict";
import test from "node:test";
import { POST } from "../app/api/performance/route";
import { logger } from "../lib/logger";
import { withLogContext } from "../lib/log-context";
import {
  PERFORMANCE_ROUTES, claimPerformanceMetric, performanceMetricName, performanceNetwork, performanceRoute, performanceSampleRate,
  type PerformanceMetricName,
} from "../lib/performance-metrics";
import {
  PERFORMANCE_MAX_BODY_BYTES, createPerformanceRateLimit,
  performanceMetricSchema, performanceRequestPreflight, readPerformanceBody,
} from "../lib/performance-metrics-server";

const payload = {
  name: "LCP", value: 1234.5, route: "/progress/tasks/[id]", device: "narrow", network: "4g", version: "2026.10.23.1",
};

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/performance", {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

test("性能路由只输出固定模板，不保留对象标识、参数、锚点或未知页面", () => {
  for (const route of PERFORMANCE_ROUTES) assert.equal(performanceRoute(route.replaceAll("[id]", "private-object-123")), route);
  for (const route of ["/uploads/private.png", "/api/auth/callback/feishu", "/login?code=private", "/profile#private", "/progress/tasks/%2Fprivate", "https://private.example/profile"]) {
    assert.equal(performanceRoute(route), null);
  }
  assert.equal(performanceRoute("/progress/tasks/private-object-123"), "/progress/tasks/[id]");
  assert.equal(performanceNetwork("wifi-office-name"), "unknown");
  assert.equal(performanceNetwork("4g"), "4g");
  assert.equal(performanceMetricName("FID"), false);
  assert.equal(performanceMetricName("INP"), true);
});

test("性能采样默认关闭，非法采样率不启用", () => {
  for (const value of [undefined, "", "abc", "NaN", "Infinity", "-0.1", "1.1"]) assert.equal(performanceSampleRate(value), 0);
  assert.equal(performanceSampleRate("0.05"), 0.05);
  assert.equal(performanceSampleRate("1"), 1);
});

test("同一文档每项指标只采集首个有效值，隐藏恢复后的更新不会重复进入分位数", () => {
  const sent = new Set<PerformanceMetricName>();
  assert.equal(claimPerformanceMetric(sent, "INP", NaN), false);
  assert.equal(claimPerformanceMetric(sent, "INP", -1), false);
  assert.equal(claimPerformanceMetric(sent, "FID", 10), false);
  assert.equal(claimPerformanceMetric(sent, "INP", 100), true);
  assert.equal(claimPerformanceMetric(sent, "INP", 100), false);
  assert.equal(claimPerformanceMetric(sent, "INP", 350), false);
  assert.equal(claimPerformanceMetric(sent, "CLS", 0), true);
  assert.equal(claimPerformanceMetric(sent, "CLS", 0.1), false);
  assert.deepEqual([...sent], ["INP", "CLS"]);
  assert.equal(claimPerformanceMetric(new Set(), "INP", 350), true);
});

test("性能Schema严格拒绝身份、原始URL、未知字段及无界指标", () => {
  assert.equal(performanceMetricSchema.safeParse(payload).success, true);
  for (const extra of [{ id: "private" }, { userId: "private" }, { entries: [] }, { url: "https://example.com" }, { cookies: "private" }]) {
    assert.equal(performanceMetricSchema.safeParse({ ...payload, ...extra }).success, false);
  }
  for (const value of [NaN, Infinity, -1, 600_001]) assert.equal(performanceMetricSchema.safeParse({ ...payload, value }).success, false);
  assert.equal(performanceMetricSchema.safeParse({ ...payload, name: "CLS", value: 101 }).success, false);
  assert.equal(performanceMetricSchema.safeParse({ ...payload, route: "/progress/tasks/private-id" }).success, false);
  assert.equal(performanceMetricSchema.safeParse({ ...payload, network: "my-private-wifi" }).success, false);
  assert.equal(performanceMetricSchema.safeParse({ ...payload, version: "2026.10.23.1\n" }).success, false);
});

test("匿名指标限制来源、Content-Type、声明和实际body字节，关闭时不读取body", async () => {
  const previous = process.env.APP_ALLOWED_ORIGINS;
  process.env.APP_ALLOWED_ORIGINS = "http://localhost:3000";
  try {
    assert.equal(performanceRequestPreflight(request(payload), "1"), null);
    assert.equal(performanceRequestPreflight(request(payload), undefined), 204);
    assert.equal(performanceRequestPreflight(request(payload, { origin: "https://elsewhere.example" }), "0"), 403);
    assert.equal(performanceRequestPreflight(request(payload, { "sec-fetch-site": "same-site" }), "1"), 403);
    assert.equal(performanceRequestPreflight(request(payload, { "content-type": "text/plain" }), "1"), 415);
    assert.equal(performanceRequestPreflight(request(payload, { "content-length": "1025" }), "1"), 413);
    assert.equal(performanceRequestPreflight(request(payload, { "content-length": "bad" }), "1"), 413);
    assert.deepEqual(await readPerformanceBody(request(payload)), payload);
    await assert.rejects(readPerformanceBody(request("中".repeat(PERFORMANCE_MAX_BODY_BYTES))), /指标请求过大/);
    const invalid = new Request("http://localhost:3000/api/performance", { method: "POST", body: "{" });
    await assert.rejects(readPerformanceBody(invalid));
  } finally {
    if (previous === undefined) delete process.env.APP_ALLOWED_ORIGINS;
    else process.env.APP_ALLOWED_ORIGINS = previous;
  }
});

test("性能限流只保留固定窗口计数，无用户/IP键，达到上限后停止", () => {
  const allow = createPerformanceRateLimit(2);
  assert.equal(allow(60_000), true);
  assert.equal(allow(60_001), true);
  assert.equal(allow(60_002), false);
  assert.equal(allow(119_999), false);
  assert.equal(allow(120_000), true);
  assert.equal(allow(1), true);
});

test("指标POST只记录白名单值，不沿用业务身份上下文；默认关闭及无效body均不记日志", async (t) => {
  const previousRate = process.env.PERFORMANCE_SAMPLE_RATE;
  const previousOrigins = process.env.APP_ALLOWED_ORIGINS;
  process.env.APP_ALLOWED_ORIGINS = "http://localhost:3000";
  const entries: unknown[][] = [];
  t.mock.method(logger, "info", (...args: unknown[]) => { entries.push(args); });
  try {
    delete process.env.PERFORMANCE_SAMPLE_RATE;
    assert.equal((await POST(request(payload))).status, 204);
    assert.equal(entries.length, 0);
    process.env.PERFORMANCE_SAMPLE_RATE = "1";
    assert.equal((await POST(request({ ...payload, userId: "private-user" }))).status, 400);
    assert.equal(entries.length, 0);
    const response = await withLogContext({ actorOpenId: "private-user", actorName: "private-name", entityId: "private-entity" }, () => POST(request(payload)));
    assert.equal(response.status, 204);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.equal(entries.length, 1);
    assert.equal(entries[0][0], "performance.web_vital");
    const fields = entries[0][1] as Record<string, unknown>;
    for (const key of ["requestId", "actorOpenId", "actorName", "entityId", "entityType"]) assert.equal(fields[key], undefined);
    assert.equal(fields.route, "/progress/tasks/[id]");
    assert.equal(JSON.stringify(entries).includes("private-user"), false);
  } finally {
    if (previousRate === undefined) delete process.env.PERFORMANCE_SAMPLE_RATE;
    else process.env.PERFORMANCE_SAMPLE_RATE = previousRate;
    if (previousOrigins === undefined) delete process.env.APP_ALLOWED_ORIGINS;
    else process.env.APP_ALLOWED_ORIGINS = previousOrigins;
  }
});
