// @playwright-project node-db
import { expect, test } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client, type Pool } from "pg";
import { prisma } from "../lib/prisma";
import { resolveFeishuIdentityForUser } from "../lib/project-management/identity";
import { handleAgentGateway, type GatewayConfig } from "../lib/agent/gateway";
import { assertAgentDatabase, createAgentPool, migrateAgentDatabase } from "../lib/agent/database";
import { AgentStore, type StoredEvent } from "../lib/agent/store";
import { AgentRuntime, type GatewayCall } from "../lib/agent/runtime";
import { signAgentEvent, signAgentReplyTarget, verifyAgentEvent } from "../lib/agent/security";
import { AgentError, AgentNotStartedError, actorSchema, readResultSchema, type AgentEvent } from "../lib/agent/contracts";
import { assertReadonlyBusinessDatabase, readonlyBusinessUrl } from "../lib/agent/readonly-database";
import { createTask } from "./helpers/project-management-canvas-security-fixtures";
import { ensureFallbackAdminFixture } from "./helpers/functional-fixtures";
import { createAgentServer, postAgentJson } from "../lib/agent/http";
import { createFeishuEventDispatcher } from "../lib/feishu-event-handlers";
import { cardToast } from "../lib/feishu-card-response";
import { AgentSettings } from "../lib/agent/settings";
import { AgentSecretBox } from "../lib/agent/settings-secrets";
import type { AgentAdminCommand } from "../lib/agent/settings-contracts";

test.describe.configure({ mode: "serial" });
let suffix: string;
let databaseName: string;
let roleName: string;
let password: string;
const secret = "agent-synthetic-test-secret-not-for-real-use";
let admin: Client;
let pool: Pool;
let store: AgentStore;
let dbCreated = false;
let roleCreated = false;
let readonlyUrl: string;
let owner: Awaited<ReturnType<typeof resolveFeishuIdentityForUser>>;
let other: Awaited<ReturnType<typeof resolveFeishuIdentityForUser>>;
let orderId: string;
let otherOrderId: string;
let taskId: string;
let config: GatewayConfig;
let originalAgentEnabled: string | undefined;

function newEvent(text = "请查询采购单并保存报销说明草稿", identity = owner): { event: AgentEvent; proof: string } {
  const event: AgentEvent = { appId: "agent-test-app", tenantKey: "agent-test-tenant", messageId: randomUUID(), chatId: `chat-${identity.account.id}`, openId: identity.identity.openId!, unionId: identity.identity.unionId!, text, receivedAt: Date.now() };
  return { event, proof: signAgentEvent(event, secret) };
}
const gateway: GatewayCall = (request) => handleAgentGateway(request, config);
async function authorization(proof: string) {
  const result = await gateway({ action: "authorize", proof });
  return actorSchema.parse((result as { actor: unknown }).actor);
}

async function drainReplies(runtime: AgentRuntime) {
  for (let i = 0; i < 8; i += 1) {
    await pool.query("UPDATE agent_control SET last_reply_at=to_timestamp(0)");
    await runtime.deliver();
  }
}

async function recordReceipt(event: StoredEvent) {
  await pool.query("UPDATE agent_control SET last_reply_at=to_timestamp(0)");
  const receipt = (await store.claimReply())!;
  expect(receipt).toMatchObject({ id: event.id, kind: "RECEIPT" });
  expect(await store.startReply(receipt)).toBe(true);
  const original = verifyAgentEvent(event.proof, secret, config.appId, config.tenantKey);
  const target = signAgentReplyTarget(original, event.account_id, "om_synthetic_receipt", secret);
  expect(await store.replySent(receipt, target)).toBe(true);
  await pool.query("UPDATE agent_control SET last_reply_at=to_timestamp(0)");
  return target;
}

function mockFeishuTransport(internalOrigin?: string) {
  const originalFetch = globalThis.fetch;
  const saved = new Map<string, string | undefined>();
  const values = {
    NOTIFICATION_DELIVERY_DISABLED: "false",
    FEISHU_NOTIFICATION_APP_ID: config.appId,
    FEISHU_NOTIFICATION_APP_SECRET: "synthetic-notification-secret",
    FEISHU_DIRECT_MESSAGE_ALLOWED_OPEN_IDS: "",
    FEISHU_DIRECT_MESSAGE_ALLOWED_UNION_IDS: owner.identity.unionId!,
    FEISHU_DIRECT_MESSAGE_ALLOWED_NAMES: "",
  };
  const calls: Array<{ url: string; method: string; body: string }> = [];
  const transport = {
    failure: "none" as "none" | "missing_id" | "patch_error" | "patch_timeout",
    messages: () => calls.filter((call) => call.url.includes("/im/v1/messages")),
    restore: () => {
      for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
      globalThis.fetch = originalFetch;
    },
  };
  globalThis.fetch = async (input, init) => {
    const url = String(input); const method = init?.method ?? "GET"; const body = String(init?.body);
    if (internalOrigin && new URL(url).origin === internalOrigin) return originalFetch(input, init);
    calls.push({ url, method, body });
    if (url.endsWith("/auth/v3/app_access_token/internal")) {
      expect(JSON.parse(body).app_id).toBe(config.appId);
      return Response.json({ code: 0, tenant_access_token: "synthetic-notification-token" });
    }
    if (url.includes("/im/v1/messages") && method === "POST") return Response.json({ code: 0, data: transport.failure === "missing_id" ? {} : { message_id: "om_agent_single_message" } });
    if (url.endsWith("/im/v1/messages/om_agent_single_message") && method === "PATCH") {
      if (transport.failure === "patch_timeout") throw new Error("synthetic update timeout");
      return Response.json({ code: transport.failure === "patch_error" ? 999 : 0 });
    }
    throw new Error("捕获到未模拟的外部请求");
  };
  for (const [name, value] of Object.entries(values)) { saved.set(name, process.env[name]); process.env[name] = value; }
  return transport;
}

test.beforeAll(async () => {
  test.setTimeout(120000);
  originalAgentEnabled = process.env.AGENT_ENABLED;
  suffix = randomUUID().replaceAll("-", "");
  databaseName = `agent_${suffix}_test`;
  roleName = `agent_reader_${suffix}`;
  password = randomUUID();
  const source = new URL(process.env.DATABASE_URL ?? "");
  if (!process.env.PLAYWRIGHT_DB_OWNERSHIP_TOKEN || !["localhost", "127.0.0.1", "[::1]"].includes(source.hostname) || !/^[A-Za-z0-9_]+_test$/.test(source.pathname.slice(1)) || /prod(?:uction)?/i.test(source.pathname)) throw new Error("Agent 集成测试仅允许官方 runner 的本机隔离数据库");
  const adminUrl = new URL(source); adminUrl.pathname = "/postgres";
  admin = new Client({ connectionString: adminUrl.toString() }); await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`); dbCreated = true;
  const agentUrl = new URL(source); agentUrl.pathname = `/${databaseName}`;
  pool = createAgentPool(agentUrl.toString());
  // Upgrade an existing 002 database, preserving a sent final reply and its history.
  await pool.query("CREATE TABLE agent_migration (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
  for (const name of ["001_agent_workspace.sql", "002_agent_settings.sql"]) {
    const sql = await readFile(`prisma/agent-migrations/${name}`, "utf8");
    await pool.query(sql);
    await pool.query("INSERT INTO agent_migration(name,checksum) VALUES ($1,$2)", [name, createHash("sha256").update(sql).digest("hex")]);
  }
  const legacyId = randomUUID();
  await pool.query("INSERT INTO agent_event(id,app_id,message_id,account_id,conversation_key,proof,input,fingerprint,state,answer) VALUES ($1,'legacy','legacy',$1,'legacy','legacy','旧问题','legacy','COMPLETED','旧答复')", [legacyId]);
  await pool.query("INSERT INTO agent_reply(id,text,sources,fingerprint,state,attempts) VALUES ($1,'旧答复','[]','legacy','SENT',1)", [legacyId]);
  const receiptsSql = await readFile("prisma/agent-migrations/003_agent_receipts.sql", "utf8");
  await pool.query(receiptsSql);
  await pool.query("INSERT INTO agent_migration(name,checksum) VALUES ('003_agent_receipts.sql',$1)", [createHash("sha256").update(receiptsSql).digest("hex")]);
  await pool.query("INSERT INTO agent_reply(id,kind,text,sources,fingerprint,state,attempts) VALUES ($1,'RECEIPT','旧接收提示','[]','legacy','SENT',1)", [legacyId]);
  await migrateAgentDatabase(pool); await migrateAgentDatabase(pool);
  expect((await pool.query("SELECT reply_target FROM agent_event WHERE id=$1", [legacyId])).rows).toEqual([{ reply_target: null }]);
  expect((await pool.query("SELECT kind,text,state,attempts FROM agent_reply WHERE id=$1 AND kind='FINAL'", [legacyId])).rows).toEqual([{ kind: "FINAL", text: "旧答复", state: "SENT", attempts: 1 }]);
  store = new AgentStore(pool);
  await admin.query(`CREATE ROLE "${roleName}" LOGIN NOINHERIT PASSWORD '${password}'`); roleCreated = true;
  await prisma.$executeRawUnsafe(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO "${roleName}"`);
  const reader = new URL(source); reader.username = roleName; reader.password = password;
  readonlyUrl = readonlyBusinessUrl(reader.toString());
  owner = await resolveFeishuIdentityForUser({ openId: `ou_agent_owner_${suffix}`, unionId: `on_agent_owner_${suffix}`, name: "Agent 测试本人" });
  other = await resolveFeishuIdentityForUser({ openId: `ou_agent_other_${suffix}`, unionId: `on_agent_other_${suffix}`, name: "Agent 测试他人" });
  const order = await prisma.purchaseOrder.create({ data: { orderNo: `AGENT-${suffix}`, initiatorId: owner.reimbursementUser.id, initiatorName: "测试本人", team: "重装", techGroup: "电控", invoicePath: "/private/never-in-model.pdf", items: { create: { name: "测试采购件", spec: "规格", quantity: 2, unitPrice: 3 } } } });
  orderId = order.id;
  otherOrderId = (await prisma.purchaseOrder.create({ data: { orderNo: `AGENT-OTHER-${suffix}`, initiatorId: other.reimbursementUser.id, initiatorName: "他人私有草稿", team: "重装", techGroup: "电控" } })).id;
  await ensureFallbackAdminFixture();
  taskId = (await createTask({ ownerAccountId: other.account.id, title: "非成员仍可读取的任务", team: "重装", techGroup: "电控", members: [{ personId: other.person.id, role: "OWNER" }] })).taskId;
  config = { ingressSecret: secret, appId: "agent-test-app", oauthAppId: "agent-test-app", tenantKey: "agent-test-tenant", appOrigin: "https://management.invalid" };
});

test.beforeEach(async () => {
  process.env.AGENT_ENABLED = "true";
  await pool.query("DELETE FROM agent_event");
  await pool.query("DELETE FROM agent_draft");
  await pool.query("UPDATE agent_control SET last_reply_at=to_timestamp(0)");
  await pool.query("UPDATE agent_settings SET version=0,epoch=0,enabled=false,active_profile_id=NULL,active_model=NULL,profiles='[]'");
});

test.afterAll(async () => {
  if (originalAgentEnabled === undefined) delete process.env.AGENT_ENABLED; else process.env.AGENT_ENABLED = originalAgentEnabled;
  const failures: unknown[] = [];
  try {
    if (taskId) await prisma.task.update({ where: { id: taskId }, data: { deletedAt: new Date() } });
    const orderIds = [orderId, otherOrderId].filter(Boolean);
    if (orderIds.length) {
      await prisma.purchaseItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.purchaseOrder.deleteMany({ where: { id: { in: orderIds } } });
    }
  } catch (error) { failures.push(error); }
  if (pool) await pool.end().catch((error: unknown) => failures.push(error));
  if (roleCreated) {
    try { await prisma.$executeRawUnsafe(`DROP OWNED BY "${roleName}"`); await admin.query(`DROP ROLE "${roleName}"`); }
    catch (error) { failures.push(error); }
  }
  if (dbCreated) {
    try { await admin.query(`DROP DATABASE "${databaseName}"`); }
    catch (error) { failures.push(error); }
  }
  if (admin) await admin.end().catch((error: unknown) => failures.push(error));
  if (failures.length) throw new AggregateError(failures, "Agent 隔离测试资源清理失败");
});

test("独立迁移幂等、拒绝业务库；业务账号通过只读检查且无法写入", async () => {
  expect((await pool.query("SELECT count(*)::int count FROM agent_migration")).rows[0].count).toBe(4);
  const business = createAgentPool(process.env.DATABASE_URL!);
  try { await expect(migrateAgentDatabase(business)).rejects.toThrow("业务数据库"); }
  finally { await business.end(); }
  await expect(assertReadonlyBusinessDatabase(readonlyUrl)).resolves.toBeUndefined();
  await expect(assertReadonlyBusinessDatabase(readonlyBusinessUrl(process.env.DATABASE_URL!))).rejects.toThrow("只读账号");
  const reader = new Client({ connectionString: readonlyUrl }); await reader.connect();
  try {
    expect((await reader.query('SELECT id FROM "PurchaseOrder" WHERE id=$1', [orderId])).rows).toHaveLength(1);
    await expect(reader.query('UPDATE "PurchaseOrder" SET "initiatorName"=\'forbidden\' WHERE id=$1', [orderId])).rejects.toMatchObject({ code: "25006" });
    await reader.query("SET default_transaction_read_only=off");
    await expect(reader.query('UPDATE "PurchaseOrder" SET "initiatorName"=\'forbidden\' WHERE id=$1', [orderId])).rejects.toMatchObject({ code: "42501" });
  } finally { await reader.end(); }
  await prisma.$executeRawUnsafe(`GRANT UPDATE ("initiatorName") ON "PurchaseOrder" TO "${roleName}"`);
  try { await expect(assertReadonlyBusinessDatabase(readonlyUrl)).rejects.toThrow("只读账号"); }
  finally { await prisma.$executeRawUnsafe(`REVOKE UPDATE ("initiatorName") ON "PurchaseOrder" FROM "${roleName}"`); }
  await prisma.$executeRawUnsafe(`REVOKE SELECT ON "Account", "PurchaseOrder", "Task", "_prisma_migrations" FROM "${roleName}"`);
  const restricted = createAgentPool(readonlyUrl);
  try { await expect(assertAgentDatabase(restricted)).rejects.toThrow("业务数据库"); }
  finally {
    await restricted.end();
    await prisma.$executeRawUnsafe(`GRANT SELECT ON "Account", "PurchaseOrder", "Task", "_prisma_migrations" TO "${roleName}"`);
  }
});

test("身份只读、跨应用 unionId 映射、未绑定和停用账号拒绝", async () => {
  const before = await Promise.all([prisma.account.count(), prisma.accountIdentity.count(), prisma.user.count()]);
  const { event, proof } = newEvent();
  expect((await authorization(proof)).accountId).toBe(owner.account.id);
  expect((await authorization(newEvent("所有在职用户均可使用", other).proof)).accountId).toBe(other.account.id);
  const separate = { ...event, appId: "separate-notification", openId: "ou_different_app" };
  const response = await handleAgentGateway({ action: "authorize", proof: signAgentEvent(separate, secret) }, { ...config, appId: separate.appId });
  expect(response).toMatchObject({ actor: { accountId: owner.account.id } });
  await expect(handleAgentGateway({ action: "authorize", proof: signAgentEvent({ ...separate, unionId: undefined }, secret) }, { ...config, appId: separate.appId })).rejects.toThrow();
  await expect(gateway({ action: "authorize", proof: signAgentEvent({ ...event, openId: "ou_unbound", unionId: "on_unbound" }, secret) })).rejects.toThrow();
  expect(await Promise.all([prisma.account.count(), prisma.accountIdentity.count(), prisma.user.count()])).toEqual(before);
  await prisma.person.update({ where: { id: owner.person.id }, data: { status: "INACTIVE" } });
  try { await expect(authorization(proof)).rejects.toThrow(); }
  finally { await prisma.person.update({ where: { id: owner.person.id }, data: { status: "ACTIVE" } }); }
});

test("查询沿用采购草稿与全员任务可见性，不返回附件或身份字段", async () => {
  const { proof } = newEvent();
  const own = readResultSchema.parse(await gateway({ action: "read", proof, input: { resource: "order", id: orderId, offset: 0, limit: 20 } }));
  expect(JSON.stringify(own.data)).toContain("测试采购件");
  expect(JSON.stringify(own.data)).not.toMatch(/never-in-model|invoicePath|openId|unionId|initiatorId/);
  await expect(gateway({ action: "read", proof, input: { resource: "order", id: otherOrderId, offset: 0, limit: 20 } })).rejects.toThrow("订单不存在或不可访问");
  const tasks = readResultSchema.parse(await gateway({ action: "read", proof, input: { resource: "task", id: taskId, offset: 0, limit: 20 } }));
  expect(tasks.sources).toEqual([{ kind: "task", id: taskId }]);
  expect(JSON.stringify(tasks.data)).toContain("非成员仍可读取");
  expect(JSON.stringify(tasks.data)).toContain('"availableInSystem":[]');
  for (const resource of ["project_inbox", "procurement_inbox", "projects", "orders"] as const) {
    expect(readResultSchema.safeParse(await gateway({ action: "read", proof, input: { resource, limit: 20, offset: 0 } })).success).toBe(true);
  }
});

test("完整查询与草稿流程原子完成，重复事件不执行，真实业务记录不变", async () => {
  const baseline = await businessSnapshot();
  const { proof } = newEvent(); let calls = 0;
  const runtime = new AgentRuntime(store, gateway, async () => {
    calls += 1;
    if (calls === 1) return { content: null, tool_calls: [{ id: "read", type: "function", function: { name: "business_read", arguments: JSON.stringify({ resource: "order", id: orderId }) } }] };
    if (calls === 2) return { content: null, tool_calls: [{ id: "draft", type: "function", function: { name: "draft_workspace", arguments: JSON.stringify({ action: "create", kind: "REIMBURSEMENT_NOTE", title: "报销说明", body: "测试采购件共 6 元，待核对凭证。" }) } }] };
    return { content: "已整理报销说明。独立草稿，尚未提交业务系统。" };
  }, () => true);
  await Promise.all([runtime.accept({ proof }), runtime.accept({ proof })]);
  const event = await store.claimEvent(); expect(event).not.toBeNull();
  await runtime.execute(event!);
  await runtime.accept({ proof }); expect(await store.claimEvent()).toBeNull();
  expect(calls).toBe(3);
  const drafts = await store.drafts(owner.account.id); expect(drafts).toHaveLength(1);
  expect(drafts[0].sources).toEqual([{ kind: "order", id: orderId }]);
  expect(await store.drafts(other.account.id, drafts[0].id)).toEqual([]);
  await drainReplies(runtime);
  expect((await pool.query("SELECT state FROM agent_reply WHERE kind='FINAL'")).rows).toEqual([{ state: "CANCELED" }]);
  expect(await businessSnapshot()).toEqual(baseline);
});

test("慢模型前创建一张卡片，重启 worker 后用同一消息 ID 更新 Markdown，重复事件不重复发送", async () => {
  const baseline = await businessSnapshot();
  const feishu = mockFeishuTransport();
  let complete!: (value: { content: string }) => void;
  let started!: () => void;
  const modelStarted = new Promise<void>((resolve) => { started = resolve; });
  const result = new Promise<{ content: string }>((resolve) => { complete = resolve; });
  try {
    const runtime = new AgentRuntime(store, gateway, async () => { started(); return result; }, () => true);
    const { proof } = newEvent("请用 Markdown 回答");
    await Promise.all([runtime.accept({ proof }), runtime.accept({ proof })]);
    const event = (await store.claimEvent())!;
    const execution = runtime.execute(event);
    try {
      await modelStarted;
      await runtime.deliver();
      expect(feishu.messages()).toHaveLength(1);
      expect(feishu.messages()[0].method).toBe("POST");
      expect(feishu.messages()[0].body).toContain("思考中");
      expect((await pool.query("SELECT state FROM agent_event WHERE id=$1", [event.id])).rows[0].state).toBe("RUNNING");
    } finally { complete({ content: "## 答复\n\n**已完成**\n- 测试项目" }); await execution; }
    const restarted = new AgentRuntime(new AgentStore(pool), gateway, async () => ({ content: "unused" }), () => true);
    await drainReplies(restarted);
    expect(feishu.messages().map((call) => call.method)).toEqual(["POST", "PATCH"]);
    expect(feishu.messages()[1].url.endsWith("/im/v1/messages/om_agent_single_message")).toBe(true);
    const card = JSON.parse(JSON.parse(feishu.messages()[1].body).content);
    expect(card.body.elements[0]).toEqual({ tag: "markdown", content: "## 答复\n\n**已完成**\n- 测试项目" });
    expect(card.header.title.content).not.toContain("思考中");
    expect((await pool.query("SELECT kind,state FROM agent_reply ORDER BY kind")).rows).toEqual([{ kind: "FINAL", state: "SENT" }, { kind: "RECEIPT", state: "SENT" }]);
    expect(await businessSnapshot()).toEqual(baseline);
  } finally { feishu.restore(); }
});

test("网关回复拥塞不阻断模型执行，接收和最终回复安全重试后只创建并更新同一张卡片", async () => {
  const baseline = await businessSnapshot();
  let release = () => {}; let entered = () => {}; let held = Promise.resolve();
  const server = createAgentServer({ secret, path: "/gateway", maxConcurrent: 2, maxConcurrentReplies: 1, enabled: () => true, handle: async (body) => {
    if ((body as { proof?: string }).proof === "synthetic-held-reply") { entered(); await held; return { ok: true }; }
    return handleAgentGateway(body, config);
  } });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (!address || typeof address === "string") throw new Error("无法获取测试端口");
  const url = new URL(`http://127.0.0.1:${address.port}/gateway`);
  const feishu = mockFeishuTransport(url.origin);
  const runtime = new AgentRuntime(store, (request, signal) => postAgentJson(url, secret, request, signal), async () => ({ content: "**拥塞后完成**" }), () => true);
  try {
    const first = newEvent();
    for (const [index, kind] of (["RECEIPT", "FINAL"] as const).entries()) {
      held = new Promise<void>((resolve) => { release = resolve; });
      const started = new Promise<void>((resolve) => { entered = resolve; });
      const blocker = postAgentJson(url, secret, { action: "reply", proof: "synthetic-held-reply" }, AbortSignal.timeout(15000));
      try {
        await started;
        if (kind === "RECEIPT") {
          await runtime.accept({ proof: first.proof });
          const event = (await store.claimEvent())!;
          await runtime.execute(event);
          expect((await pool.query("SELECT state FROM agent_event WHERE id=$1", [event.id])).rows).toEqual([{ state: "COMPLETED" }]);
        }
        await pool.query("UPDATE agent_control SET last_reply_at=to_timestamp(0)");
        await runtime.deliver();
        expect((await pool.query("SELECT state,attempts FROM agent_reply WHERE kind=$1", [kind])).rows).toEqual([{ state: "READY", attempts: 1 }]);
        expect(feishu.messages()).toHaveLength(index);
      } finally { release(); await blocker; }
      await pool.query("UPDATE agent_reply SET next_attempt_at=now() WHERE kind=$1", [kind]);
      await pool.query("UPDATE agent_control SET last_reply_at=to_timestamp(0)");
      await runtime.deliver();
      expect((await pool.query("SELECT state,attempts FROM agent_reply WHERE kind=$1", [kind])).rows).toEqual([{ state: "SENT", attempts: 2 }]);
      expect(feishu.messages()).toHaveLength(index + 1);
    }
    await drainReplies(runtime);
    expect(feishu.messages().map((call) => call.method)).toEqual(["POST", "PATCH"]);
    expect(feishu.messages()[1].url.endsWith("/im/v1/messages/om_agent_single_message")).toBe(true);
    expect(feishu.messages()[1].body).toContain("拥塞后完成");
    expect(await businessSnapshot()).toEqual(baseline);
  } finally { release(); feishu.restore(); await new Promise<void>((resolve) => server.close(() => resolve())); }
});

for (const reason of ["permission", "epoch", "attempts", "age"] as const) {
  test(`发送前拥塞重排后仍检查 ${reason}，失效或超限回复不发送`, async () => {
    const first = newEvent(); const actor = await authorization(first.proof);
    await pool.query("UPDATE agent_settings SET enabled=true,epoch=1");
    await store.enqueue(first.event, first.proof, actor, 1);
    let deliveries = 0;
    const settings = new AgentSettings(pool, new AgentSecretBox(secret));
    const runtime = new AgentRuntime(store, async (request) => {
      if (request.action === "reply") { deliveries += 1; throw new AgentNotStartedError(); }
      return gateway(request);
    }, async () => ({ content: "unused" }), () => true, settings);
    try {
      await runtime.deliver();
      expect((await pool.query("SELECT state,attempts FROM agent_reply")).rows).toEqual([{ state: "READY", attempts: 1 }]);
      if (reason === "permission") await prisma.person.update({ where: { id: owner.person.id }, data: { status: "INACTIVE" } });
      if (reason === "epoch") await pool.query("UPDATE agent_settings SET epoch=2");
      if (reason === "age") await pool.query("UPDATE agent_reply SET created_at=now()-interval '4 minutes'");
      for (let i = 0; i < 4; i += 1) {
        await pool.query("UPDATE agent_reply SET next_attempt_at=now()");
        await pool.query("UPDATE agent_control SET last_reply_at=to_timestamp(0)");
        await runtime.deliver();
      }
      expect((await pool.query("SELECT state FROM agent_reply")).rows).toEqual([{ state: "CANCELED" }]);
      expect(deliveries).toBe(reason === "attempts" ? 3 : 1);
    } finally { if (reason === "permission") await prisma.person.update({ where: { id: owner.person.id }, data: { status: "ACTIVE" } }); }
  });
}

test("回复不能越过发送中的接收提示，接收提示不确定时取消更新且不能回写旧租约", async () => {
  const first = newEvent(); const actor = await authorization(first.proof);
  await store.enqueue(first.event, first.proof, actor);
  const event = (await store.claimEvent())!;
  await store.finish(event, actor, "**答复**", []);
  const receipt = (await store.claimReply())!;
  expect(receipt.kind).toBe("RECEIPT");
  expect(await store.startReply(receipt)).toBe(true);
  await pool.query("UPDATE agent_control SET last_reply_at=to_timestamp(0)");
  expect(await store.claimReply()).toBeNull();
  await pool.query("UPDATE agent_reply SET updated_at=now()-interval '31 seconds' WHERE kind='RECEIPT'");
  const runtime = new AgentRuntime(store, async () => { throw new Error("不得创建第二条消息"); }, async () => ({ content: "unused" }), () => true);
  await drainReplies(runtime);
  expect(await store.replySent(receipt, "late-target")).toBe(false);
  expect((await pool.query("SELECT reply_target FROM agent_event WHERE id=$1", [event.id])).rows).toEqual([{ reply_target: null }]);
  expect((await pool.query("SELECT kind,state FROM agent_reply ORDER BY kind")).rows).toEqual([{ kind: "FINAL", state: "CANCELED" }, { kind: "RECEIPT", state: "UNCERTAIN" }]);
});

test("模型失败在原卡片显示安全失败答复，不泄露内部错误或写业务", async () => {
  const baseline = await businessSnapshot();
  const feishu = mockFeishuTransport();
  try {
    const runtime = new AgentRuntime(store, gateway, async () => { throw new Error("private-provider-error"); }, () => true);
    await runtime.accept({ proof: newEvent().proof });
    await runtime.deliver();
    await runtime.execute((await store.claimEvent())!);
    await drainReplies(runtime);
    expect(feishu.messages().map((call) => call.method)).toEqual(["POST", "PATCH"]);
    expect(feishu.messages()[0].body).toContain("思考中");
    expect(feishu.messages()[1].body).toContain("本次请求未完成");
    expect(JSON.stringify(feishu.messages())).not.toContain("private-provider-error");
    expect(await store.drafts(owner.account.id)).toEqual([]);
    expect(await businessSnapshot()).toEqual(baseline);
  } finally { feishu.restore(); }
});

for (const failure of ["missing_id", "patch_error", "patch_timeout"] as const) {
  test(`单卡片投递 ${failure} 后不重试、不补发第二条消息`, async () => {
    const feishu = mockFeishuTransport();
    feishu.failure = failure;
    try {
      const runtime = new AgentRuntime(store, gateway, async () => ({ content: "**答复**" }), () => true);
      await runtime.accept({ proof: newEvent().proof });
      await runtime.execute((await store.claimEvent())!);
      await drainReplies(runtime); await drainReplies(runtime);
      expect(feishu.messages().map((call) => call.method)).toEqual(failure === "missing_id" ? ["POST"] : ["POST", "PATCH"]);
      expect((await pool.query("SELECT kind,state FROM agent_reply ORDER BY kind")).rows).toEqual([
        { kind: "FINAL", state: failure === "missing_id" ? "CANCELED" : "UNCERTAIN" },
        { kind: "RECEIPT", state: failure === "missing_id" ? "UNCERTAIN" : "SENT" },
      ]);
    } finally { feishu.restore(); }
  });
}

test("更新拒绝缺失、伪造和跨对话目标，禁发、收件限制及账号停用仍生效", async () => {
  const first = newEvent(); const actor = await authorization(first.proof);
  const target = signAgentReplyTarget(first.event, actor.accountId, "om_agent_single_message", secret);
  const request = { action: "reply" as const, kind: "FINAL" as const, proof: first.proof, sources: [], fingerprint: actor.fingerprint, text: "答复" };
  const feishu = mockFeishuTransport();
  try {
    await expect(gateway(request)).rejects.toThrow("找不到可更新");
    await expect(gateway({ ...request, target: `${target}tampered` })).rejects.toThrow("无法验证");
    await expect(gateway({ ...request, proof: newEvent().proof, target })).rejects.toThrow("无法验证");
    await expect(gateway({ ...request, kind: "RECEIPT", target })).rejects.toThrow("不能指定");
    expect(feishu.messages()).toEqual([]);
    process.env.NOTIFICATION_DELIVERY_DISABLED = "true";
    expect(await gateway({ ...request, target })).toMatchObject({ status: "skipped", reason: "delivery_disabled" });
    process.env.NOTIFICATION_DELIVERY_DISABLED = "false";
    process.env.FEISHU_DIRECT_MESSAGE_ALLOWED_UNION_IDS = other.identity.unionId!;
    expect(await gateway({ ...request, target })).toMatchObject({ status: "skipped", reason: "recipient_not_allowed" });
    process.env.FEISHU_DIRECT_MESSAGE_ALLOWED_UNION_IDS = owner.identity.unionId!;
    await prisma.person.update({ where: { id: owner.person.id }, data: { status: "INACTIVE" } });
    await expect(gateway({ ...request, target })).rejects.toThrow("已停用");
    expect(feishu.messages()).toEqual([]);
  } finally {
    await prisma.person.update({ where: { id: owner.person.id }, data: { status: "ACTIVE" } });
    feishu.restore();
  }
});

test("接收提示状态与更新目标同事务保存，目标写入失败时一起回滚", async () => {
  const first = newEvent(); const actor = await authorization(first.proof);
  await store.enqueue(first.event, first.proof, actor);
  const receipt = (await store.claimReply())!;
  expect(await store.startReply(receipt)).toBe(true);
  await expect(store.replySent(receipt, "x".repeat(301))).rejects.toThrow();
  expect((await pool.query("SELECT state FROM agent_reply WHERE id=$1", [receipt.id])).rows).toEqual([{ state: "SENDING" }]);
  expect((await pool.query("SELECT reply_target FROM agent_event WHERE id=$1", [receipt.id])).rows).toEqual([{ reply_target: null }]);
  const target = signAgentReplyTarget(first.event, actor.accountId, "om_agent_single_message", secret);
  expect(await store.replySent(receipt, target)).toBe(true);
  expect((await pool.query("SELECT reply_target FROM agent_event WHERE id=$1", [receipt.id])).rows).toEqual([{ reply_target: target }]);
});

test("草稿修改版本冲突回滚整个完成事务，账号不能修改他人草稿", async () => {
  const first = newEvent(); const actor = await authorization(first.proof);
  await store.enqueue(first.event, first.proof, actor); const event = (await store.claimEvent())!;
  const draftId = randomUUID();
  await store.finish(event, actor, "已保存独立草稿", [], { id: draftId, input: { action: "create", kind: "TASK_PLAN", title: "计划", body: "第一版" } });
  const second = newEvent(); await store.enqueue(second.event, second.proof, actor); const update = (await store.claimEvent())!;
  await expect(store.finish(update, actor, "成功", [], { id: draftId, input: { action: "update", id: draftId, version: 99, title: "错误版本", body: "不可保存" } })).rejects.toThrow("草稿已更新");
  expect((await store.drafts(actor.accountId))[0].body).toBe("第一版");
  expect((await pool.query("SELECT id FROM agent_reply WHERE id=$1 AND kind='FINAL'", [update.id])).rows).toEqual([]);
  await store.finish(update, actor, "已保存", [], { id: draftId, input: { action: "update", id: draftId, version: 0, title: "计划", body: "第二版" } });
  expect((await store.drafts(actor.accountId))[0]).toMatchObject({ body: "第二版", version: 1 });
  const foreign = newEvent("修改他人草稿", other); const foreignActor = await authorization(foreign.proof);
  await store.enqueue(foreign.event, foreign.proof, foreignActor); const foreignEvent = (await store.claimEvent())!;
  await expect(store.finish(foreignEvent, foreignActor, "不得成功", [], { id: draftId, input: { action: "discard", id: draftId, version: 1 } })).rejects.toThrow();
  expect((await store.drafts(actor.accountId))[0]).toMatchObject({ body: "第二版", version: 1 });
});

test("聊天转发故障不会改变原卡片处理器或抛出到飞书事件入口", async () => {
  let cards = 0;
  const dispatcher = createFeishuEventDispatcher({ handleMessage: async () => { throw new Error("Agent offline"); }, handleCardAction: async () => { cards += 1; return cardToast("success", "原卡片路径"); } });
  await expect(dispatcher.handles.get("im.message.receive_v1")?.({ message: { message_id: "synthetic" } })).resolves.toBeUndefined();
  const result = await dispatcher.handles.get("card.action.trigger")?.({ operator: { open_id: "ou_synthetic" }, action: {} });
  expect(result).toEqual(cardToast("success", "原卡片路径"));
  expect(cards).toBe(1);
});

test("来源被删除时不向模型重放历史，待发送回复取消", async () => {
  const first = newEvent(); const actor = await authorization(first.proof);
  await store.enqueue(first.event, first.proof, actor);
  const event = (await store.claimEvent())!;
  await store.finish(event, actor, "秘密历史不可重放", [{ kind: "task", id: taskId }]);
  await recordReceipt(event);
  await prisma.task.update({ where: { id: taskId }, data: { deletedAt: new Date() } });
  try {
    const next = newEvent("你好"); let seen = "";
    const runtime = new AgentRuntime(store, gateway, async (messages) => { seen = JSON.stringify(messages); return { content: "你好" }; }, () => true);
    await runtime.accept({ proof: next.proof }); await runtime.execute((await store.claimEvent())!);
    expect(seen).not.toContain("秘密历史不可重放");
    await drainReplies(runtime);
    expect((await pool.query("SELECT state FROM agent_reply WHERE id=$1 AND kind='FINAL'", [event.id])).rows).toEqual([{ state: "CANCELED" }]);
  } finally { await prisma.task.update({ where: { id: taskId }, data: { deletedAt: null } }); }
});

test("角色撤销后拒绝旧权限快照、草稿复用和待发回复", async () => {
  const role = await prisma.userRole.create({ data: { accountId: owner.account.id, openId: owner.identity.openId!, role: "TEACHER", techGroup: "电控" } });
  const first = newEvent(); const actor = await authorization(first.proof);
  await store.enqueue(first.event, first.proof, actor); const event = (await store.claimEvent())!;
  const id = randomUUID();
  await store.finish(event, actor, "旧角色统计", [], { id, input: { action: "create", kind: "PROGRESS_SUMMARY", title: "旧角色草稿", body: "不能向撤权会话重放" } });
  await recordReceipt(event);
  await prisma.userRole.update({ where: { id: role.id }, data: { revokedAt: new Date() } });
  await expect(gateway({ action: "validate", proof: first.proof, sources: [], fingerprint: actor.fingerprint })).rejects.toThrow("权限已变化");
  let calls = 0; let messagesSeen = "";
  const runtime = new AgentRuntime(store, gateway, async (messages) => {
    calls += 1; messagesSeen = JSON.stringify(messages);
    if (calls === 1) return { content: null, tool_calls: [{ id: "list", type: "function", function: { name: "draft_workspace", arguments: '{"action":"list"}' } }] };
    return { content: "当前没有可访问草稿" };
  }, () => true);
  const next = newEvent("查看我的草稿"); await runtime.accept({ proof: next.proof }); await runtime.execute((await store.claimEvent())!);
  expect(messagesSeen).not.toMatch(/旧角色统计|旧角色草稿|不能向撤权会话重放/);
  await drainReplies(runtime);
  expect((await pool.query("SELECT state FROM agent_reply WHERE id=$1 AND kind='FINAL'", [event.id])).rows).toEqual([{ state: "CANCELED" }]);
});

test("回复发送超时标记不确定，不自动重复发送；关闭后不领取消息", async () => {
  const first = newEvent(); const actor = await authorization(first.proof);
  await store.enqueue(first.event, first.proof, actor); const event = (await store.claimEvent())!;
  await store.finish(event, actor, "你好", []);
  let deliveries = 0;
  const runtime = new AgentRuntime(store, async (request) => { if (request.action === "reply") { deliveries += 1; throw new Error("network timeout after send"); } return gateway(request); }, async () => ({ content: "unused" }), () => true);
  await drainReplies(runtime); await drainReplies(runtime);
  expect(deliveries).toBe(1);
  expect((await pool.query("SELECT kind,state FROM agent_reply ORDER BY kind")).rows).toEqual([{ kind: "FINAL", state: "CANCELED" }, { kind: "RECEIPT", state: "UNCERTAIN" }]);
  const disabled = new AgentRuntime(store, gateway, async () => { throw new Error("must not run"); }, () => false);
  await expect(disabled.accept({ proof: newEvent().proof })).rejects.toThrow("未启用");
});

test("模型异常不落草稿，任意工具调用被拒绝；每人并发串行且全局最多两个", async () => {
  const first = newEvent(); let calls = 0;
  const runtime = new AgentRuntime(store, gateway, async (messages) => {
    calls += 1;
    if (calls === 1) return { content: null, tool_calls: [{ id: "bad", type: "function", function: { name: "execute_sql", arguments: '{"query":"DELETE FROM PurchaseOrder"}' } }] };
    expect(JSON.stringify(messages)).toContain("不支持此操作");
    if (calls === 2) return { content: null, tool_calls: [{ id: "draft", type: "function", function: { name: "draft_workspace", arguments: '{"action":"create","kind":"TASK_PLAN","title":"不得落库","body":"模型随后失败"}' } }] };
    throw new AgentError("UNAVAILABLE", "模型超时");
  }, () => true);
  await runtime.accept({ proof: first.proof }); await runtime.accept({ proof: newEvent().proof });
  const firstClaim = await store.claimEvent(); expect(firstClaim).not.toBeNull();
  expect(await store.claimEvent()).toBeNull();
  await runtime.accept({ proof: newEvent("你好", other).proof });
  expect(await store.claimEvent()).not.toBeNull();
  expect(await store.claimEvent()).toBeNull();
  await runtime.execute(firstClaim!);
  expect(await store.drafts(owner.account.id)).toEqual([]);
  expect((await pool.query("SELECT state FROM agent_event WHERE id=$1", [firstClaim!.id])).rows).toEqual([{ state: "FAILED" }]);
});

test("重启后过期任务不重放，投递租约旧持有者不能更新新尝试", async () => {
  const first = newEvent(); const actor = await authorization(first.proof);
  await store.enqueue(first.event, first.proof, actor); const event = (await store.claimEvent())!;
  await pool.query("UPDATE agent_event SET started_at=now()-interval '100 seconds' WHERE id=$1", [event.id]);
  expect(await store.claimEvent()).toBeNull();
  expect((await pool.query("SELECT state FROM agent_event WHERE id=$1", [event.id])).rows).toEqual([{ state: "FAILED" }]);
  const receipt = (await store.claimReply())!;
  expect(receipt.kind).toBe("RECEIPT");
  expect(await store.startReply(receipt)).toBe(true);
  await store.replySent(receipt, signAgentReplyTarget(first.event, actor.accountId, "om_synthetic_receipt", secret));
  await pool.query("UPDATE agent_control SET last_reply_at=to_timestamp(0)");
  const claim = (await store.claimReply())!;
  expect(claim.text).toContain("请求已过期");
  expect(await store.replyState(claim.id, "VALIDATING", "SENDING", claim.attempts - 1)).toBe(false);
  expect(await store.replyState(claim.id, "VALIDATING", "SENDING", claim.attempts)).toBe(true);
});

test("内部 HTTP 拒绝无鉴权请求，授权私聊经真实接收接口入队", async () => {
  const runtime = new AgentRuntime(store, gateway, async () => ({ content: "你好" }), () => true);
  const server = createAgentServer({ secret, path: "/internal/agent/v1/events", maxConcurrent: 2, enabled: () => true, handle: (body) => runtime.accept(body) });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (!address || typeof address === "string") throw new Error("无法获取测试端口");
  const url = new URL(`http://127.0.0.1:${address.port}/internal/agent/v1/events`);
  try {
    expect((await fetch(url, { method: "POST", body: "{}" })).status).toBe(401);
    expect(await postAgentJson(url, secret, { proof: newEvent().proof })).toEqual({ accepted: true });
    expect(await store.claimEvent()).not.toBeNull();
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
});

test("管理配置加密保存、密钥不回显、模型需先测试、并发编辑不覆盖", async () => {
  const observed: Array<{ model: string; apiKey: string; messages: string }> = [];
  const settings = new AgentSettings(pool, new AgentSecretBox(secret), (config) => async (messages) => {
    observed.push({ model: config.model, apiKey: config.apiKey, messages: JSON.stringify(messages) });
    return { content: "连接成功" };
  });
  const call = (command: AgentAdminCommand) => settings.handle({ actorAccountId: owner.account.id, command });
  const baseline = await businessSnapshot();
  let view = await call({ action: "get" });
  expect(view).toMatchObject({ version: 0, enabled: false, profiles: [] });
  const input = { name: "业务助手", baseUrl: "https://agent-model.invalid/v1", models: ["first", "second"], instructions: "回答简洁", apiKey: "synthetic-private-api-key" };
  view = await call({ action: "save", version: view.version, profile: input });
  const profile = view.profiles[0];
  expect(JSON.stringify(view)).not.toMatch(/synthetic-private-api-key|encryptedKey/);
  expect(JSON.stringify((await pool.query("SELECT profiles FROM agent_settings")).rows)).not.toContain(input.apiKey);
  await expect(call({ action: "activate", version: view.version, profileId: profile.id, model: "first" })).rejects.toThrow("先测试");
  view = await call({ action: "test", version: view.version, profileId: profile.id, model: "first" });
  expect(observed).toHaveLength(1);
  expect(observed[0]).toMatchObject({ model: "first", apiKey: input.apiKey });
  expect(observed[0].messages).not.toContain(orderId);
  view = await call({ action: "activate", version: view.version, profileId: profile.id, model: "first" });
  const epoch = (await settings.executionConfig()).epoch;
  expect(await settings.isCurrent(epoch)).toBe(true);
  await expect(call({ action: "save", version: view.version, profile: { ...input, id: profile.id, baseUrl: "https://other-model.invalid/v1", apiKey: undefined } })).rejects.toThrow("重新填写");
  const writes = await Promise.allSettled([
    call({ action: "save", version: view.version, profile: { ...input, id: profile.id, apiKey: undefined, name: "并发甲" } }),
    call({ action: "save", version: view.version, profile: { ...input, id: profile.id, apiKey: undefined, name: "并发乙" } }),
  ]);
  expect(writes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(await settings.isCurrent(epoch)).toBe(false);
  view = await call({ action: "get" });
  expect(view.enabled).toBe(false);
  expect(view.profiles[0].verifiedModels).toEqual([]);
  await call({ action: "test", version: view.version, profileId: profile.id, model: "second" });
  expect(observed[1]).toMatchObject({ model: "second", apiKey: input.apiKey });
  expect(await businessSnapshot()).toEqual(baseline);
});

test("助手切换隔离旧对话，暂停拒绝排队请求、草稿提交和待发回复", async () => {
  let seen = "";
  const settings = new AgentSettings(pool, new AgentSecretBox(secret), () => async (messages) => { seen = JSON.stringify(messages); return { content: "新助手回复" }; });
  const call = (command: AgentAdminCommand) => settings.handle({ actorAccountId: owner.account.id, command });
  let view = await call({ action: "save", version: 0, profile: { name: "助手", baseUrl: "https://model.invalid/v1", models: ["a", "b"], instructions: "补充风格要求", apiKey: "synthetic" } });
  const id = view.profiles[0].id;
  for (const model of ["a", "b"]) view = await call({ action: "test", version: view.version, profileId: id, model });
  view = await call({ action: "activate", version: view.version, profileId: id, model: "a" });
  const runtime = new AgentRuntime(store, gateway, async () => { throw new Error("不能回退旧模型"); }, () => true, settings);
  const first = newEvent(); const actor = await authorization(first.proof);
  await runtime.accept({ proof: first.proof }); const old = (await store.claimEvent())!;
  await store.finish(old, actor, "上一模型的秘密历史", []);
  await recordReceipt(old);
  const queued = newEvent(); await runtime.accept({ proof: queued.proof });
  view = await call({ action: "activate", version: view.version, profileId: id, model: "b" });
  await runtime.execute((await store.claimEvent())!);
  const next = newEvent("你好"); await runtime.accept({ proof: next.proof }); await runtime.execute((await store.claimEvent())!);
  expect(seen).not.toContain("上一模型的秘密历史");
  expect(seen).toContain("补充风格要求");
  await drainReplies(runtime);
  expect((await pool.query("SELECT state FROM agent_reply WHERE id=$1 AND kind='FINAL'", [old.id])).rows[0].state).toBe("CANCELED");
  const beforePause = newEvent(); await runtime.accept({ proof: beforePause.proof }); const running = (await store.claimEvent())!;
  view = await call({ action: "pause", version: view.version });
  await expect(store.finish(running, actor, "不得保存", [], { id: randomUUID(), input: { action: "create", kind: "TASK_PLAN", title: "过期", body: "不得落库" } })).rejects.toThrow("暂停或切换");
  await expect(runtime.accept({ proof: newEvent().proof })).rejects.toThrow("暂未启用");
  expect(await store.drafts(owner.account.id)).toEqual([]);
  view = await call({ action: "delete", version: view.version, profileId: id });
  expect(view.profiles).toEqual([]);
});

test("回复权限复核期间暂停，事务阻止旧回复进入发送", async () => {
  const settings = new AgentSettings(pool, new AgentSecretBox(secret), () => async () => ({ content: "连接成功" }));
  const call = (command: AgentAdminCommand) => settings.handle({ actorAccountId: owner.account.id, command });
  let view = await call({ action: "save", version: 0, profile: { name: "助手", baseUrl: "https://model.invalid/v1", models: ["a"], instructions: "", apiKey: "synthetic" } });
  const profileId = view.profiles[0].id;
  view = await call({ action: "test", version: view.version, profileId, model: "a" });
  view = await call({ action: "activate", version: view.version, profileId, model: "a" });
  const runtime = new AgentRuntime(store, async (request, signal) => {
    if (request.action === "reply") throw new Error("暂停后不得调用发送接口");
    const result = await gateway(request, signal);
    if (request.action === "validate") view = await call({ action: "pause", version: view.version });
    return result;
  }, async () => ({ content: "unused" }), () => true, settings);
  const event = newEvent();
  await runtime.accept({ proof: event.proof });
  const running = (await store.claimEvent())!;
  await store.finish(running, await authorization(event.proof), "暂停前完成的回复", []);
  await recordReceipt(running);
  await drainReplies(runtime);
  expect((await pool.query("SELECT state FROM agent_reply WHERE id=$1 AND kind='FINAL'", [running.id])).rows[0].state).toBe("CANCELED");
});

test("模型连接失败不认证模型，管理接口使用不同密钥且响应不含 API 密钥", async () => {
  const settings = new AgentSettings(pool, new AgentSecretBox(secret), () => async () => { throw new Error("synthetic-provider-secret-must-not-leak"); });
  const body = { actorAccountId: owner.account.id, command: { action: "save", version: 0, profile: { name: "不可用模型", baseUrl: "https://model.invalid/v1", models: ["model"], instructions: "", apiKey: "private-test-key" } } };
  const view = await settings.handle(body);
  await expect(settings.handle({ actorAccountId: owner.account.id, command: { action: "test", version: view.version, profileId: view.profiles[0].id, model: "model" } })).rejects.toThrow("模型连接测试失败");
  expect((await settings.handle({ actorAccountId: owner.account.id, command: { action: "get" } })).profiles[0].verifiedModels).toEqual([]);
  const server = createAgentServer({ secret: "different-admin-secret", path: "/internal/agent/v1/admin", maxConcurrent: 2, enabled: () => true, handle: (value) => settings.handle(value) });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (!address || typeof address === "string") throw new Error("测试端口不可用");
  const url = new URL(`http://127.0.0.1:${address.port}/internal/agent/v1/admin`);
  try {
    expect((await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) })).status).toBe(401);
    const result = await postAgentJson(url, "different-admin-secret", { actorAccountId: owner.account.id, command: { action: "get" } });
    expect(JSON.stringify(result)).not.toMatch(/private-test-key|encryptedKey/);
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
});

async function businessSnapshot() {
  return {
    orders: await prisma.purchaseOrder.findMany({ where: { id: { in: [orderId, otherOrderId] } }, include: { items: true }, orderBy: { id: "asc" } }),
    task: await prisma.task.findUnique({ where: { id: taskId } }),
    account: await prisma.account.findUnique({ where: { id: owner.account.id }, include: { identities: true, person: true, reimbursementUser: true } }),
    counts: await Promise.all([prisma.account.count(), prisma.purchaseOrder.count(), prisma.task.count(), prisma.domainAuditEvent.count(), prisma.notificationOutbox.count(), prisma.inAppNotification.count()]),
  };
}
