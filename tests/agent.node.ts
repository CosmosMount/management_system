import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { draftSchema, eventSchema, gatewayRequestSchema, mergeSources, readSchema } from "../lib/agent/contracts";
import { signAgentEvent, signAgentReplyTarget, verifyAgentEvent, verifyAgentReplyTarget } from "../lib/agent/security";
import { agentDatabaseUrl } from "../lib/agent/config";
import { forwardAgentMessage } from "../lib/agent/ingress";
import { createGatewayModel } from "../lib/agent/model";
import { readonlyBusinessUrl } from "../lib/agent/readonly-database";
import { controlledNodeTestEnvironment } from "../scripts/node-test-runner-safety";
import { AGENT_RECEIPT_TEXT, buildAgentReplyCard } from "../lib/agent/reply-card";

const secret = "test-only-agent-key-".repeat(3);
const event = () => eventSchema.parse({ appId: "notification", tenantKey: "tenant", messageId: randomUUID(), chatId: "chat", openId: "ou_test", unionId: "on_test", text: "查询本人待办", receivedAt: Date.now() });

test("卡片更新凭据绑定原消息、应用、租户、会话、对话人和账号，拒绝篡改及身份凭据混用", () => {
  const input = event(); const accountId = randomUUID();
  const target = signAgentReplyTarget(input, accountId, "om_test_message", secret);
  assert.equal(verifyAgentReplyTarget(target, input, accountId, secret), "om_test_message");
  for (const change of [{ appId: "other" }, { tenantKey: "other" }, { messageId: "other" }, { chatId: "other" }, { openId: "ou_other" }, { unionId: "on_other" }]) {
    assert.throws(() => verifyAgentReplyTarget(target, { ...input, ...change }, accountId, secret));
  }
  assert.throws(() => verifyAgentReplyTarget(target, input, randomUUID(), secret));
  assert.throws(() => verifyAgentReplyTarget(target, input, accountId, "wrong-key"));
  assert.throws(() => verifyAgentReplyTarget(target.replace("om_test_message", "om_other_message"), input, accountId, secret));
  assert.throws(() => verifyAgentReplyTarget(signAgentEvent(input, secret), input, accountId, secret));
  assert.throws(() => signAgentReplyTarget(input, accountId, "om_../../other", secret));
});

test("Agent 身份凭据拒绝伪造、错误应用/租户、过期和未来事件", () => {
  const input = event(); const proof = signAgentEvent(input, secret);
  assert.deepEqual(verifyAgentEvent(proof, secret, "notification", "tenant"), input);
  assert.throws(() => verifyAgentEvent(proof.replace(/.$/, "!"), secret, "notification", "tenant"));
  assert.throws(() => verifyAgentEvent(proof, "wrong-key", "notification", "tenant"));
  assert.throws(() => verifyAgentEvent(proof, secret, "approval", "tenant"));
  assert.throws(() => verifyAgentEvent(proof, secret, "notification", "other"));
  assert.throws(() => verifyAgentEvent(proof, secret, "notification", "tenant", input.receivedAt + 300001));
  assert.throws(() => verifyAgentEvent(proof, secret, "notification", "tenant", input.receivedAt - 30001));
  const longInput = { ...input, text: "中".repeat(8000) };
  const longProof = signAgentEvent(longInput, secret);
  assert.equal(gatewayRequestSchema.safeParse({ action: "authorize", proof: longProof }).success, true);
  assert.deepEqual(verifyAgentEvent(longProof, secret, "notification", "tenant"), longInput);
});

test("Agent 工具不能提供身份、SQL、任意 URL 或业务写动作", () => {
  assert.equal(readSchema.safeParse({ resource: "orders", actorId: randomUUID() }).success, false);
  assert.equal(readSchema.safeParse({ resource: "sql", query: "SELECT * FROM Account" }).success, false);
  assert.equal(readSchema.safeParse({ resource: "order" }).success, false);
  assert.equal(readSchema.safeParse({ resource: "orders", limit: 51 }).success, false);
  assert.equal(gatewayRequestSchema.safeParse({ action: "approve", proof: "test" }).success, false);
  assert.equal(gatewayRequestSchema.safeParse({ action: "reply", proof: "test", sources: [], fingerprint: "test", text: "test", recipient: "ou_other" }).success, false);
  assert.equal(draftSchema.safeParse({ action: "update", id: randomUUID(), title: "标题", body: "正文" }).success, false);
  assert.equal(draftSchema.safeParse({ action: "discard", id: randomUUID(), version: 0 }).success, true);
  const source = { kind: "task" as const, id: randomUUID() };
  assert.deepEqual(mergeSources([source], [source]), [source]);
});

test("Agent 数据库不能回退或指向同一业务库，只读连接强制超时与只读事务", () => {
  const saved = { agent: process.env.AGENT_DATABASE_URL, business: process.env.DATABASE_URL };
  try {
    delete process.env.AGENT_DATABASE_URL;
    assert.throws(() => agentDatabaseUrl());
    process.env.AGENT_DATABASE_URL = "postgresql://agent:fake@127.0.0.1/main";
    process.env.DATABASE_URL = "postgresql://business:fake@127.0.0.1:5432/main";
    assert.throws(() => agentDatabaseUrl());
    const readonly = new URL(readonlyBusinessUrl("postgresql://reader:fake@localhost/main?options=unsafe"));
    assert.match(readonly.searchParams.get("options") ?? "", /default_transaction_read_only=on/);
    assert.doesNotMatch(readonly.searchParams.get("options") ?? "", /unsafe/);
  } finally {
    if (saved.agent === undefined) delete process.env.AGENT_DATABASE_URL; else process.env.AGENT_DATABASE_URL = saved.agent;
    if (saved.business === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved.business;
  }
});

test("Node runner 清除继承的 Agent 数据库、网关与模型凭据并关闭入口", () => {
  const result = controlledNodeTestEnvironment({ NODE_ENV: "test", AGENT_ENABLED: "true", AGENT_DATABASE_URL: "forbidden", AGENT_MODEL_API_KEY: "forbidden", AGENT_GATEWAY_URL: "https://forbidden.invalid" }, process.cwd());
  assert.equal(result.AGENT_ENABLED, "false");
  assert.equal(result.AGENT_DATABASE_URL, undefined);
  assert.equal(result.AGENT_MODEL_API_KEY, undefined);
  assert.equal(result.AGENT_GATEWAY_URL, undefined);
});

test("飞书接入默认关闭；群聊、机器人、错误租户与旧消息不转发", async () => {
  const originalFetch = globalThis.fetch;
  const names = ["AGENT_ENABLED", "AGENT_SERVICE_URL", "AGENT_SERVICE_SECRET", "AGENT_INGRESS_SECRET", "AGENT_FEISHU_TENANT_KEY"];
  const saved = names.map((name) => [name, process.env[name]] as const);
  const requests: string[] = [];
  globalThis.fetch = async (_url, init) => { requests.push(String(init?.body)); return Response.json({ accepted: true }); };
  const incoming = { sender: { sender_type: "user", tenant_key: "tenant", sender_id: { open_id: "ou_test" } }, message: { message_id: "message", chat_id: "chat", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "你好" }), create_time: String(Date.now()) } };
  try {
    process.env.AGENT_ENABLED = "false";
    await forwardAgentMessage(incoming, "notification");
    assert.equal(requests.length, 0);
    process.env.AGENT_ENABLED = "true";
    process.env.AGENT_SERVICE_URL = "http://localhost:3011";
    process.env.AGENT_SERVICE_SECRET = secret;
    process.env.AGENT_INGRESS_SECRET = secret;
    process.env.AGENT_FEISHU_TENANT_KEY = "tenant";
    await forwardAgentMessage({ ...incoming, message: { ...incoming.message, chat_type: "group" } }, "notification");
    await forwardAgentMessage({ ...incoming, sender: { ...incoming.sender, sender_type: "app" } }, "notification");
    await forwardAgentMessage({ ...incoming, sender: { ...incoming.sender, tenant_key: "other" } }, "notification");
    await forwardAgentMessage({ ...incoming, message: { ...incoming.message, create_time: "0" } }, "notification");
    assert.equal(requests.length, 0);
    await forwardAgentMessage(incoming, "notification");
    assert.equal(requests.length, 1);
    const body = JSON.parse(requests[0]) as { proof: string };
    assert.equal(verifyAgentEvent(body.proof, secret, "notification", "tenant").text, "你好");
    let release!: () => void;
    const slowResponse = new Promise<void>((resolve) => { release = resolve; });
    const signals: AbortSignal[] = [];
    let forwarded = 0;
    globalThis.fetch = async (_url, init) => {
      forwarded += 1;
      signals.push(init!.signal!);
      await slowResponse;
      assert.equal(init!.signal!.aborted, false);
      return Response.json({ accepted: true });
    };
    try {
      await forwardAgentMessage(incoming, "notification");
      // Callback returns after its budget, but the actual request remains live.
      assert.equal(signals[0].aborted, false);
      await forwardAgentMessage(incoming, "notification");
      await forwardAgentMessage(incoming, "notification");
      assert.equal(forwarded, 2, "only two forwards may remain in flight");
    } finally {
      release();
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    }
    globalThis.fetch = async () => { forwarded += 1; return Response.json({ accepted: true }); };
    await forwardAgentMessage(incoming, "notification");
    assert.equal(forwarded, 3, "slow success must not open the circuit breaker");
    globalThis.fetch = async () => { throw new Error("offline"); };
    await assert.doesNotReject(forwardAgentMessage(incoming, "notification"));
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  }
});

test("指定模型协议只暴露查询和独立草稿工具，拒绝并行越界结果与明文公网", async () => {
  const originalFetch = globalThis.fetch;
  let captured: Record<string, unknown> | undefined;
  const model = createGatewayModel({ baseUrl: new URL("https://model.invalid/v1"), apiKey: "synthetic", model: "configured-model" });
  try {
    globalThis.fetch = async (_url, init) => { captured = JSON.parse(String(init?.body)); return Response.json({ choices: [{ message: { content: "你好", reasoning_content: "private reasoning must not be delivered" } }] }); };
    assert.deepEqual(await model([{ role: "user", content: "你好" }], new AbortController().signal), { content: "你好", tool_calls: undefined });
    assert.equal(captured?.model, "configured-model");
    assert.equal(captured?.parallel_tool_calls, false);
    assert.equal(captured?.max_completion_tokens, 2000);
    assert.doesNotMatch(JSON.stringify(captured?.tools), /execute_sql|shell|approve_order/);
    globalThis.fetch = async () => Response.json({ choices: [{ message: { content: null, tool_calls: [1, 2] } }] });
    await assert.rejects(model([], new AbortController().signal));
    assert.throws(() => createGatewayModel({ baseUrl: new URL("http://external.invalid"), apiKey: "synthetic", model: "model" }));
  } finally { globalThis.fetch = originalFetch; }
});

test("Agent 卡片使用 Markdown，用户姓名保持纯文本，不执行模型输出的卡片标签", () => {
  const text = "# 标题\n\n**加粗**\n- 第一项\n> 引用\n```ts\nconst x = 1;\n```\n[详情](https://management.invalid/progress)";
  const card = buildAgentReplyCard("测试 <at id=all></at>", `${text}\n<think>隐藏内容</think><at id=all></at>![图片](https://tracking.invalid/pixel)`, "FINAL");
  assert.equal(card.schema, "2.0");
  assert.deepEqual(card.header.title, { tag: "plain_text", content: "Agent · 测试 <at id=all></at> · 答复" });
  assert.equal(card.body.elements[0].tag, "markdown");
  assert.ok(card.body.elements[0].content?.includes(text));
  assert.doesNotMatch(card.body.elements[0].content ?? "", /<at|隐藏内容|tracking\.invalid/);
  assert.match(buildAgentReplyCard("测试", AGENT_RECEIPT_TEXT, "RECEIPT").header.title.content, /思考中/);
});

test("Agent 运行模块不能导入业务 mutation、身份补建或数据库客户端", async () => {
  for (const name of await readdir("lib/agent")) {
    const source = await readFile(`lib/agent/${name}`, "utf8");
    assert.doesNotMatch(source, /from ["'][^"']*(?:app\/actions|application\/.*service|feishu-user-sync|identity\/feishu-identity)/, name);
    if (name !== "gateway.ts") assert.doesNotMatch(source, /from ["']@\/lib\/prisma["']/, name);
  }
});
