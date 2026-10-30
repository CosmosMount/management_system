// @playwright-project ui
import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { ensureFallbackAdminFixture, loginAsAdminUser, loginAsTestUser, expectHealthyPage } from "./helpers/functional-fixtures";
import { resolveFeishuIdentityForUser } from "../lib/project-management/identity";
import type { AgentAdminCommand, AgentSettingsView } from "../lib/agent/settings-contracts";

async function mockSettings(page: Page) {
  const state: AgentSettingsView = { version: 0, enabled: false, activeProfileId: null, activeModel: null, profiles: [] };
  const commands: AgentAdminCommand[] = [];
  await page.route("**/api/agent/settings", async (route) => {
    const command = route.request().method() === "GET" ? { action: "get" as const } : route.request().postDataJSON() as AgentAdminCommand;
    commands.push(command);
    if (command.action === "save") {
      const { apiKey, ...input } = command.profile;
      const previous = state.profiles.find((item) => item.id === input.id);
      const profile = { ...input, id: input.id ?? randomUUID(), hasApiKey: Boolean(apiKey || previous?.hasApiKey), verifiedModels: [] };
      state.profiles = previous ? state.profiles.map((item) => item.id === profile.id ? profile : item) : [...state.profiles, profile];
      if (state.activeProfileId === profile.id) state.enabled = false;
    } else if (command.action === "test") {
      state.profiles.find((item) => item.id === command.profileId)!.verifiedModels.push(command.model);
    } else if (command.action === "activate") {
      state.enabled = true; state.activeProfileId = command.profileId; state.activeModel = command.model;
    } else if (command.action === "pause") state.enabled = false;
    else if (command.action === "delete") state.profiles = state.profiles.filter((item) => item.id !== command.profileId);
    if (command.action !== "get") state.version += 1;
    await route.fulfill({ json: { ok: true, settings: state } });
  });
  return { state, commands };
}

test.beforeEach(async ({ context, baseURL }) => {
  await ensureFallbackAdminFixture();
  await loginAsAdminUser(context, baseURL);
});

for (const width of [1440, 393, 360]) {
  test(`管理员保存助手、切换模型和助手、暂停，密钥不回显 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
    const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
    const { state, commands } = await mockSettings(page);
    await page.goto("/admin/agent");
    await expect(page.getByRole("heading", { name: "Agent 助手", exact: true })).toBeVisible();
    await expect(page.getByText("还没有助手配置，请先新增助手。")).toBeVisible();
    await page.getByRole("button", { name: "新增助手", exact: true }).click();
    const name = "项目与采购综合助手".repeat(5);
    await page.getByLabel("助手名称", { exact: true }).fill(name);
    await page.getByLabel("API 地址（Base URL）", { exact: true }).fill("https://model.invalid/v1");
    await page.getByLabel("API 密钥", { exact: true }).fill("synthetic-api-secret-never-render");
    await page.getByLabel("模型名称（每行一个）", { exact: true }).fill("first-model\nsecond-model");
    await page.getByLabel("补充提示词（可选）", { exact: true }).fill("按中文列出待办。不要更改业务权限。");
    await expectHealthyPage(page);
    await page.getByRole("button", { name: "保存助手", exact: true }).click();
    await expect(page.getByText("助手已保存，请测试模型连接后启用")).toBeVisible();
    expect(commands.filter((command) => command.action === "save")).toHaveLength(1);
    expect(await page.content()).not.toContain("synthetic-api-secret-never-render");
    await expect(page.getByRole("button", { name: "启用并切换" })).toBeDisabled();
    await page.getByLabel("模型", { exact: true }).click();
    await page.getByRole("option", { name: "second-model", exact: true }).click();
    await page.getByRole("button", { name: "测试所选模型" }).click();
    await expect(page.getByText("模型连接测试成功", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "启用并切换" }).click();
    await expect(page.getByText("助手已启用，所有有效用户均可私聊使用")).toBeVisible();
    expect(state.activeModel).toBe("second-model");
    await expect(page.getByRole("button", { name: `删除${name}`, exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "新增助手", exact: true }).click();
    await page.getByLabel("助手名称", { exact: true }).fill("另一套助手");
    await page.getByLabel("API 地址（Base URL）", { exact: true }).fill("https://another.invalid/v1");
    await page.getByLabel("API 密钥", { exact: true }).fill("another-synthetic-key");
    await page.getByLabel("模型名称（每行一个）", { exact: true }).fill("third-model");
    await page.getByRole("button", { name: "保存助手", exact: true }).click();
    await expect(page.getByText("助手已保存，请测试模型连接后启用")).toBeVisible();
    await page.getByRole("button", { name: "测试所选模型" }).click();
    await expect(page.getByText("模型连接测试成功", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "启用并切换" }).click();
    await expect(page.getByText("助手已启用，所有有效用户均可私聊使用")).toBeVisible();
    expect(state.activeModel).toBe("third-model");
    await page.getByRole("button", { name: "暂停聊天" }).click();
    await expect(page.getByText("聊天已暂停，个人草稿保留")).toBeVisible();
    await page.getByRole("button", { name: "编辑另一套助手", exact: true }).click();
    await expect(page.getByLabel("API 密钥", { exact: true })).toHaveValue("");
    await page.getByRole("button", { name: "取消编辑" }).click();
    await page.getByRole("button", { name: "删除另一套助手", exact: true }).click();
    await page.getByRole("button", { name: "确认删除", exact: true }).click();
    await expect(page.getByText("助手配置已删除", { exact: true })).toBeVisible();
    expect(state.profiles).toHaveLength(1);
    await expectHealthyPage(page); expect(errors).toEqual([]);
  });
}

test("配置服务不可用可重试，字段错误可定位且不提交密钥", async ({ page }) => {
  await page.route("**/api/agent/settings", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Agent 配置服务暂不可用", code: "UNAVAILABLE" } }));
  await page.goto("/admin/agent");
  await expect(page.getByRole("region", { name: "Agent 助手" }).getByRole("alert")).toContainText("配置服务暂不可用");
  await page.unroute("**/api/agent/settings");
  const { commands } = await mockSettings(page);
  await page.getByRole("button", { name: "重新连接配置服务" }).click();
  await page.getByRole("button", { name: "新增助手", exact: true }).click();
  await page.getByRole("button", { name: "保存助手", exact: true }).click();
  await expect(page.getByLabel("助手名称", { exact: true })).toBeFocused();
  expect(commands.every((command) => command.action === "get")).toBe(true);
  await expectHealthyPage(page);
});

test("管理 API 实时鉴权，拒绝普通用户、匿名及跨站写入", async ({ page, context, baseURL, playwright }) => {
  const origin = new URL(baseURL!).origin;
  const adminRead = await context.request.get("/api/agent/settings");
  expect(adminRead.status()).toBe(503);
  const crossSite = await context.request.post("/api/agent/settings", { headers: { Origin: "https://untrusted.invalid" }, data: { action: "pause", version: 0 } });
  expect(crossSite.status()).toBe(403);
  const user = await resolveFeishuIdentityForUser({ openId: `ou_agent_ui_${randomUUID()}`, name: "普通 Agent 用户" });
  await loginAsTestUser(context, baseURL, { openId: user.identity.openId!, name: "普通 Agent 用户" });
  expect((await context.request.get("/api/agent/settings")).status()).toBe(403);
  expect((await context.request.post("/api/agent/settings", { headers: { Origin: origin }, data: { action: "pause", version: 0 } })).status()).toBe(403);
  await page.goto("/admin/agent");
  await expect(page).not.toHaveURL(/\/admin\/agent/);
  await expectHealthyPage(page);
  // A separate request context cannot regain cookies from in-flight page requests.
  const anonymousRequest = await playwright.request.newContext({ baseURL });
  try {
    const anonymous = await anonymousRequest.get("/api/agent/settings", { maxRedirects: 0 });
    expect(anonymous.status()).toBe(307);
    expect(new URL(anonymous.headers().location, origin).pathname).toBe("/login");
  } finally { await anonymousRequest.dispose(); }
});
