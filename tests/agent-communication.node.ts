import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { AgentError, AgentNotStartedError } from "../lib/agent/contracts";
import { createAgentServer, postAgentJson } from "../lib/agent/http";
import { forwardAgentMessage } from "../lib/agent/ingress";

const secret = "synthetic-agent-communication-secret";
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}
async function listen(t: TestContext, options: Partial<Parameters<typeof createAgentServer>[0]> = {}) {
  const server = createAgentServer({ secret, path: "/gateway", maxConcurrent: 2, enabled: () => true, handle: async () => ({ ok: true }), ...options });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  return new URL(`http://127.0.0.1:${address.port}/gateway`);
}
function rawPost(url: URL, body: unknown) {
  return fetch(url, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
}

test("单用户非法输入和业务拒绝不影响其他用户，基础设施失败仍熔断并恢复", async () => {
  const oldFetch = globalThis.fetch; const oldNow = Date.now;
  const values = { AGENT_ENABLED: "true", AGENT_SERVICE_URL: "http://localhost:3011", AGENT_SERVICE_SECRET: secret, AGENT_INGRESS_SECRET: "synthetic-agent-ingress-secret-only", AGENT_FEISHU_TENANT_KEY: "test-tenant" };
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  let tick = oldNow(); Date.now = () => tick;
  const incoming = (user: string, text = "你好") => ({ sender: { sender_type: "user", tenant_key: "test-tenant", sender_id: { open_id: `ou_${user}` } }, message: { message_id: randomUUID(), chat_id: `chat-${user}`, chat_type: "p2p", message_type: "text", content: JSON.stringify({ text }), create_time: String(tick) } });
  try {
    Object.assign(process.env, values);
    for (const scenario of ["long", "json", "identity", "time", "empty", "DENIED", "INVALID", "LIMIT", "CONFLICT", "BUSY"] as const) {
      let calls = 0;
      globalThis.fetch = async () => {
        calls += 1;
        if (calls === 1 && ["DENIED", "INVALID", "LIMIT", "CONFLICT", "BUSY"].includes(scenario)) {
          return Response.json({ code: scenario }, { status: scenario === "DENIED" ? 403 : scenario === "BUSY" ? 429 : 400 });
        }
        return Response.json({ accepted: true });
      };
      const invalid = incoming("first", scenario === "long" ? "中".repeat(8001) : scenario === "empty" ? " " : "你好");
      if (scenario === "json") invalid.message.content = "{";
      if (scenario === "identity") invalid.sender.sender_id.open_id = "invalid";
      if (scenario === "time") invalid.message.create_time = String(tick + 0.5);
      await forwardAgentMessage(invalid, "notification");
      const before = calls;
      assert.equal(before, ["long", "json", "identity", "time", "empty"].includes(scenario) ? 0 : 1);
      await forwardAgentMessage(incoming("second"), "notification");
      assert.equal(calls, before + 1, scenario);
    }
    for (const failure of ["network", "unavailable", "protocol"] as const) {
      tick += 11_000; let calls = 0;
      globalThis.fetch = async () => {
        calls += 1;
        if (failure === "network") throw new Error("synthetic network failure");
        return failure === "unavailable" ? new Response(null, { status: 503 }) : new Response("malformed");
      };
      await forwardAgentMessage(incoming("first"), "notification");
      await forwardAgentMessage(incoming("second"), "notification");
      assert.equal(calls, 1, failure);
      tick += 10_001;
      globalThis.fetch = async () => { calls += 1; return Response.json({ accepted: true }); };
      await forwardAgentMessage(incoming("second"), "notification");
      assert.equal(calls, 2, failure);
    }
  } finally {
    Date.now = oldNow; globalThis.fetch = oldFetch;
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});

test("内部 HTTP 保留错误分类、屏蔽远端错误文本，handler 错误不冒充未开始处理", async (t) => {
  let failure: Error = new AgentError("DENIED", "synthetic-private-payload"); let calls = 0;
  const url = await listen(t, { handle: async () => { calls += 1; throw failure; } });
  for (const code of ["DENIED", "INVALID", "LIMIT", "CONFLICT", "UNAVAILABLE", "BUSY"] as const) {
    failure = new AgentError(code, "synthetic-private-payload"); const before = calls;
    await assert.rejects(postAgentJson(url, secret, {}), (error: unknown) => error instanceof AgentError && error.code === code && !error.message.includes("synthetic-private-payload") && !(error instanceof AgentNotStartedError));
    assert.equal(calls, before + 1);
  }
  failure = new AgentNotStartedError();
  const response = await rawPost(url, {});
  assert.equal(response.status, 429);
  assert.equal((await response.json()).dispatch, undefined);
  const before = calls;
  await assert.rejects(postAgentJson(url, secret, {}), (error: unknown) => error instanceof AgentError && !(error instanceof AgentNotStartedError));
  assert.equal(calls, before + 1);
  failure = new Error("synthetic-private-payload");
  await assert.rejects(postAgentJson(url, secret, {}), (error: unknown) => error instanceof AgentError && error.code === "UNAVAILABLE" && !error.message.includes("synthetic-private-payload"));
  const invalid = z.string().safeParse(1); assert.equal(invalid.success, false); failure = invalid.error!;
  await assert.rejects(postAgentJson(url, secret, {}), (error: unknown) => error instanceof AgentError && error.code === "INVALID");
});

test("网关两个控制请求与一个回复独立限流，慢回复不占用查询名额", { timeout: 10000 }, async (t) => {
  const control = gate(); const reply = gate(); const controlsEntered = gate(); const replyEntered = gate();
  t.after(() => { control.resolve(); reply.resolve(); });
  let controls = 0; let replies = 0;
  const url = await listen(t, { maxConcurrentReplies: 1, handle: async (body) => {
    if ((body as { action: string }).action === "reply") { replies += 1; replyEntered.resolve(); await reply.promise; }
    else { controls += 1; if (controls === 2) controlsEntered.resolve(); await control.promise; }
    return { ok: true };
  } });
  const pending = [rawPost(url, { action: "authorize" }), rawPost(url, { action: "read" }), rawPost(url, { action: "reply" })];
  try {
    await Promise.all([controlsEntered.promise, replyEntered.promise]);
    for (const action of ["validate", "reply"]) {
      const response = await rawPost(url, { action });
      assert.equal(response.status, 429);
      assert.deepEqual(await response.json(), { code: "BUSY", dispatch: "not_started" });
    }
    assert.equal(controls, 2); assert.equal(replies, 1);
    control.resolve(); await Promise.all(pending.slice(0, 2));
    assert.deepEqual(await postAgentJson(url, secret, { action: "validate" }), { ok: true });
    assert.equal(controls, 3); assert.equal(replies, 1);
  } finally { control.resolve(); reply.resolve(); await Promise.all(pending); }
});

test("明确的发送前拥塞可以退避恢复，拒绝期间 handler 未被调用", { timeout: 10000 }, async (t) => {
  const held = gate(); const entered = gate(); let calls = 0;
  t.after(() => { held.resolve(); });
  const url = await listen(t, { maxConcurrent: 1, handle: async () => { calls += 1; entered.resolve(); await held.promise; return { ok: true }; } });
  const first = rawPost(url, {});
  try {
    await entered.promise;
    const retry = postAgentJson(url, secret, {});
    await delay(80); assert.equal(calls, 1);
    held.resolve();
    assert.deepEqual(await retry, { ok: true });
    assert.equal(calls, 2);
  } finally { held.resolve(); await first; }
});

test("发送前拥塞最多五次请求；取消退避后不再发请求", async () => {
  const original = globalThis.fetch; let calls = 0;
  globalThis.fetch = async () => { calls += 1; return Response.json({ code: "BUSY", dispatch: "not_started" }, { status: 429 }); };
  const url = new URL("http://localhost:3012/gateway");
  try {
    await assert.rejects(postAgentJson(url, secret, {}), AgentNotStartedError);
    assert.equal(calls, 5);
    calls = 0;
    const controller = new AbortController();
    const canceled = postAgentJson(url, secret, {}, controller.signal);
    const rejection = assert.rejects(canceled, (error: unknown) => error instanceof Error && error.name === "AbortError" && !(error instanceof AgentNotStartedError));
    await delay(20); controller.abort(); await rejection; await delay(220);
    assert.equal(calls, 1);
    await assert.rejects(postAgentJson(url, secret, {}, controller.signal));
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});

test("普通 429/503、协议错误和网络错误均不安全重试，先前拥塞不会掩盖后续不确定结果", async () => {
  const original = globalThis.fetch; const url = new URL("http://localhost:3012/gateway");
  const responses = [
    () => new Response(null, { status: 503 }),
    () => new Response(null, { status: 429 }),
    () => Response.json({ code: "BUSY" }, { status: 429 }),
    () => Response.json({ code: "BUSY", dispatch: "not_started" }, { status: 503 }),
    () => Response.json({ code: "BUSY", dispatch: "not_started", extra: "x".repeat(5000) }, { status: 429 }),
    () => new Response("malformed", { status: 429 }),
    () => new Response("malformed", { status: 200 }),
    () => Response.json({ extra: "x".repeat(256_000) }),
    () => { throw new Error("synthetic timeout"); },
  ];
  try {
    for (const response of responses) {
      for (const busyFirst of [false, true]) {
        let calls = 0;
        globalThis.fetch = async () => {
          calls += 1;
          if (busyFirst && calls === 1) return Response.json({ code: "BUSY", dispatch: "not_started" }, { status: 429 });
          return response();
        };
        await assert.rejects(postAgentJson(url, secret, {}), (error: unknown) => error instanceof Error && !(error instanceof AgentNotStartedError));
        assert.equal(calls, busyFirst ? 2 : 1);
      }
    }
  } finally { globalThis.fetch = original; }
});
