// @playwright-project ui
import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";
import { createDeadlineTask } from "./helpers/current-node-deadline-fixtures";
import {
  createAccountPerson,
  createTaskOptionFixtures,
  grantGlobalProjectAdministrator,
} from "./helpers/project-management-canvas-security-fixtures";
import { expectHealthyPage, loginAsTestUser } from "./helpers/functional-fixtures";

test.beforeAll(async () => {
  const administrator = await createAccountPerson(`到期UI门禁 ${randomUUID()}`);
  await grantGlobalProjectAdministrator(administrator.account.id);
});

async function expectDeadlineRulesInteraction(page: Page) {
  const region = page.getByRole("region", { name: "参与任务", exact: true });
  const trigger = region.getByRole("button", { name: "到期规则", exact: true });
  const legend = region.getByLabel("节点到期图例");
  await expect(legend).toBeHidden();
  if (test.info().project.name === "desktop") {
    await trigger.hover();
    await expect(legend).toBeVisible();
    await legend.hover();
    await expect(legend).toBeVisible();
    await expectHealthyPage(page);
    await region.getByRole("heading", { name: "参与任务", exact: true }).hover();
  } else {
    await trigger.tap();
    await expect(legend).toBeVisible();
    await expectHealthyPage(page);
    await trigger.tap();
  }
  await expect(legend).toBeHidden();
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(legend).toBeVisible();
  await expect(legend).toContainText("72 小时内");
  await page.keyboard.press("Escape");
  await expect(legend).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(legend).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(legend).toBeHidden();
}

test("空任务工作台仍可悬浮、点击和键盘查看到期规则", async ({ page, context, baseURL }) => {
  const owner = await createAccountPerson(`到期规则空态 ${randomUUID()}`);
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await loginAsTestUser(context, baseURL, { openId: owner.openId, name: owner.person.displayName });
  await page.goto("/progress");
  const region = page.getByRole("region", { name: "参与任务", exact: true });
  await expect(region.getByText("当前没有有效参与的任务。", { exact: true })).toBeVisible();
  await expectDeadlineRulesInteraction(page);
  expect(errors).toEqual([]);
});

test("工作台完整任务表保留风险排序，共享时钟跨界和聚焦更新", async ({ page, context, baseURL }) => {
  test.setTimeout(120_000);
  const owner = await createAccountPerson(`到期预览 ${randomUUID()}`);
  const nowMs = Date.now();
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  for (let index = 0; index < 6; index += 1) {
    await createDeadlineTask(owner, { dueAt: new Date(nowMs + 5 * 86_400_000 + index * 60_000), title: `A正常任务${index} ${randomUUID()}` });
  }
  const overdue = await createDeadlineTask(owner, { dueAt: new Date(nowMs - 86_400_000), title: `Z逾期任务${"很长的任务名称".repeat(10)}${randomUUID()}` });
  const soon = await createDeadlineTask(owner, { dueAt: new Date(nowMs + 86_400_000), title: `Z临期任务 ${randomUUID()}` });
  await page.clock.install({ time: nowMs });
  await loginAsTestUser(context, baseURL, { openId: owner.openId, name: owner.person.displayName });
  await page.goto("/progress");
  const region = page.getByRole("region", { name: "参与任务", exact: true });
  await expectDeadlineRulesInteraction(page);
  const table = region.getByRole("table", { name: "参与任务列表" });
  await expect(table.locator("tbody tr")).toHaveCount(8);
  await expect(table.locator("tbody tr").first()).toHaveAttribute("data-testid", `participating-task-${overdue.taskId}`);
  await expect(table.getByRole("columnheader", { name: "版本", exact: true })).toBeAttached();
  await expect(table.locator("tbody tr").first().getByRole("cell").last()).toHaveText("v1");
  const soonRow = region.getByTestId(`participating-task-${soon.taskId}`);
  await expect(soonRow.locator('[data-deadline-status="DUE_SOON"]')).toHaveText("即将到期");
  await expect(table.locator('[data-deadline-status="NOT_DUE"]')).toHaveCount(6);
  await expect(table.locator('[data-deadline-status="NOT_DUE"]').first()).toHaveText("距到期超过 3 天");
  await expectHealthyPage(page);
  await region.screenshot({ path: test.info().outputPath("deadline-workbench.png"), animations: "disabled" });
  await page.clock.fastForward(25 * 60 * 60_000);
  await expect(soonRow.locator('[data-deadline-status="OVERDUE"]')).toHaveText("已逾期");
  await page.clock.setSystemTime(new Date(nowMs));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(soonRow.locator('[data-deadline-status="DUE_SOON"]')).toBeVisible();
  await region.getByTestId(`participating-task-${overdue.taskId}`).getByRole("link").click();
  await expect(page).toHaveURL((url) => url.pathname === `/progress/tasks/${overdue.taskId}`);
  await expectHealthyPage(page);
  expect(errors).toEqual([]);
});

test("任务、项目、待办、选择器与所有画布显示同一当前节点风险", async ({ page, context, baseURL }) => {
  test.setTimeout(180_000);
  const owner = await createAccountPerson(`到期跨页 ${randomUUID()}`);
  const project = await prisma.project.create({ data: { name: `到期展示项目 ${randomUUID()}`, description: "一致性回归", status: "ACTIVE", requesterAccountId: owner.account.id } });
  const fixture = await createDeadlineTask(owner, { dueAt: new Date(Date.now() - 86_400_000), projectId: project.id });
  const optionOwner = await createAccountPerson(`到期选择器隔离 ${randomUUID()}`);
  await createTaskOptionFixtures({
    ownerAccountId: optionOwner.account.id,
    ownerPersonId: optionOwner.person.id,
    titlePrefix: `000 到期选择器隔离 ${randomUUID()}`,
    count: 50,
  });
  const center = encodeURIComponent(fixture.dueAt.toISOString());
  await page.clock.install({ time: Date.now() });
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await loginAsTestUser(context, baseURL, { openId: owner.openId, name: owner.person.displayName });
  for (const path of ["/progress/tasks?mine=1", `/progress/tasks/${fixture.taskId}`, `/progress/projects/${project.id}`, "/progress/approvals"]) {
    await page.goto(path);
    await expect(page.locator(`[data-deadline-node-id="${fixture.milestoneNodeId}"]`).first()).toContainText("已逾期");
    await expect(page.locator(`[data-deadline-node-id="${fixture.pendingNodeId}"]`)).toHaveCount(0);
    await expect(page.locator(`[data-deadline-node-id="${fixture.terminationNodeId}"]`)).toHaveCount(0);
    await expectHealthyPage(page);
  }
  const canvasPaths = [
    `/progress?view=schedule&center=${center}`,
    `/progress/kanban?people=${owner.person.id}&center=${center}`,
    `/progress/resources?all=0&tasks=${fixture.taskId}&center=${center}`,
    `/progress/tasks/${fixture.taskId}?center=${center}`,
    `/progress/projects/${project.id}?center=${center}`,
  ];
  for (const path of canvasPaths) {
    await page.goto(path);
    const canvas = page.getByTestId("time-canvas-root").first();
    await expect(canvas).toBeVisible();
    const marker = canvas.locator(`[data-anchor-id="${fixture.milestoneNodeId}"], [data-anchor-id="project-node:${fixture.milestoneNodeId}"]`);
    await expect(marker).toHaveAttribute("data-deadline-status", "OVERDUE");
    await expect(marker).toHaveAccessibleName(/已逾期/);
    await expect(marker).toHaveAttribute("data-anchor-editable", "false");
    await expect(canvas.locator('[data-deadline-status="OVERDUE"][data-anchor-id]')).toHaveCount(1);
    await expectHealthyPage(page);
    if (path.includes("/tasks/") || path.includes("/projects/")) {
      const kind = path.includes("/tasks/") ? "task" : "project";
      await expect(page.getByTestId(`${kind}-detail-main-column`)).toBeVisible();
      const deadline = page.getByTestId(`${kind}-detail-main-column`).locator(`[data-deadline-node-id="${fixture.milestoneNodeId}"]`).first();
      for (const [remaining, status, label, color] of [
        [72 * 3_600_000 + 1, "NOT_DUE", "距到期超过 3 天", "success"],
        [72 * 3_600_000, "DUE_SOON", "即将到期", "warning"],
        [0, "DUE_SOON", "即将到期", "warning"],
        [-1, "OVERDUE", "已逾期", "danger"],
      ] as const) {
        await page.clock.setFixedTime(new Date(fixture.dueAt.getTime() - remaining));
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await expect(marker).toHaveAttribute("data-deadline-status", status);
        await expect(deadline).toContainText(label);
        await expect(deadline.locator(`[data-deadline-status="${status}"]`)).toHaveClass(new RegExp(`bg-${color}-soft`));
      }
      await page.clock.setSystemTime(new Date(fixture.dueAt.getTime() + 60_000));
    }
    if (path.includes("/tasks/")) {
      await expect(page.getByRole("button", { name: /当前节点.*里程碑.*已逾期/ })).toBeVisible();
      await page.screenshot({ path: test.info().outputPath("deadline-task-canvas.png"), animations: "disabled" });
      await page.clock.setSystemTime(new Date(fixture.dueAt.getTime() - 60_000));
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(page.getByRole("button", { name: /当前节点.*里程碑.*即将到期/ })).toBeVisible();
      await page.clock.fastForward(120_000);
      await expect(page.getByRole("button", { name: /当前节点.*里程碑.*已逾期/ })).toBeVisible();
    }
  }
  await page.goto("/progress/tasks/new");
  await page.clock.resume();
  const taskPicker = page.getByRole("combobox", { name: "关联 Task", exact: true });
  await taskPicker.click();
  await taskPicker.pressSequentially(fixture.title);
  const option = page.getByRole("option", { name: fixture.title, exact: true });
  await expect(option).toBeVisible();
  await expect(option).toHaveAccessibleDescription(/已逾期/);
  await page.clock.setSystemTime(new Date(fixture.dueAt.getTime() - 60_000));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(option).toHaveAccessibleDescription(/即将到期/);
  await expect(option.locator('[data-deadline-status="DUE_SOON"]')).toBeVisible();
  await option.click();
  await expect(taskPicker).toHaveValue(fixture.title);
  await expectHealthyPage(page);
  expect(errors).toEqual([]);
});

test("结束节点回退、任务终态与只读人员看板保持正确提示", async ({ page, context, baseURL }) => {
  test.setTimeout(120_000);
  const owner = await createAccountPerson(`结束到期UI ${randomUUID()}`);
  const viewer = await createAccountPerson(`只读查看者 ${randomUUID()}`);
  const fixture = await createDeadlineTask(owner, { dueAt: new Date(Date.now() - 27 * 86_400_000) });
  await prisma.$transaction([
    prisma.taskNode.update({ where: { id: fixture.milestoneNodeId }, data: { status: "COMPLETED" } }),
    prisma.taskNode.update({ where: { id: fixture.pendingNodeId }, data: { status: "COMPLETED" } }),
    prisma.task.update({ where: { id: fixture.taskId }, data: { activeMilestoneNodeId: null } }),
  ]);
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await loginAsTestUser(context, baseURL, { openId: viewer.openId, name: viewer.person.displayName });
  await page.goto(`/progress/kanban?people=${owner.person.id}`);
  const marker = page.locator(`[data-anchor-id="${fixture.terminationNodeId}"]`);
  await expect(marker).toHaveAttribute("data-deadline-status", "DUE_SOON");
  await expect(marker).toHaveAttribute("data-anchor-editable", "false");
  await expectHealthyPage(page);
  await prisma.task.update({ where: { id: fixture.taskId }, data: { status: "COMPLETED", endedAt: new Date() } });
  await page.goto(`/progress/tasks?mine=0&status=COMPLETED&q=${encodeURIComponent(fixture.title)}`);
  const row = page.getByTestId(`task-list-item-${fixture.taskId}`);
  await expect(row).toBeVisible();
  await expect(row.locator("[data-deadline-status]")).toHaveCount(0);
  await expect(row.getByText("已完成", { exact: true })).toBeVisible();
  await expectHealthyPage(page);
  expect(errors).toEqual([]);
});
