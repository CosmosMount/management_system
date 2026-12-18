// @playwright-project ui
import { expect, test } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { procurementSummaryWhere } from "../lib/procurement-visibility";
import { getSummaryExportRows } from "../lib/procurement-summary-query";
import { reimbursementReminderDueAt, runProcurementStaleReminders, runUnstartedReimbursementReminders } from "../lib/procurement-reminders";
import {
  expectHealthyPage,
  loginAsAdminUser,
  loginAsNormalUser,
  prepareFunctionalFixtures,
  resolveNormalAuthMaterial,
} from "./helpers/functional-fixtures";

test.describe.configure({ mode: "serial" });

let normalAuth: Awaited<ReturnType<typeof resolveNormalAuthMaterial>>;
let orderId: string;
let reminderOrderId: string;
let pendingPurchaseOrderId: string;
let orderNo: string;

test.beforeAll(async () => {
  normalAuth = await resolveNormalAuthMaterial();
  await prepareFunctionalFixtures(normalAuth);
  const initiator = await prisma.user.findUniqueOrThrow({ where: { openId: normalAuth.openId } });
  const createApproved = async (suffix: string) => prisma.purchaseOrder.create({
    data: {
      orderNo: `PW-SPLIT-${suffix}-${Date.now()}`,
      initiatorId: initiator.id,
      initiatorName: normalAuth.name,
      team: "重装",
      techGroup: "电控",
      totalPrice: 119,
      status: "PURCHASE_APPROVED",
      purchaseApprovedAt: new Date(Date.now() - 35 * 24 * 60 * 60 * 1000),
      items: { create: { name: `PW采购报销分离-${suffix}-${"较长的物品名称".repeat(12)}`, spec: "长名称回归", quantity: 1, unitPrice: 119 } },
    },
  });
  const order = await createApproved("UI");
  const reminderOrder = await createApproved("REMINDER");
  orderId = order.id;
  orderNo = order.orderNo;
  reminderOrderId = reminderOrder.id;
  const pendingPurchase = await prisma.purchaseOrder.create({
    data: {
      orderNo: `PW-SPLIT-PENDING-${Date.now()}`,
      initiatorId: initiator.id,
      initiatorName: normalAuth.name,
      team: "重装",
      techGroup: "电控",
      totalPrice: 119,
      status: "TEACHER_REVIEW",
    },
  });
  pendingPurchaseOrderId = pendingPurchase.id;
});

test("采购通过一个自然月后每日仅入队一次申请人报销催办", async () => {
  expect(reimbursementReminderDueAt(new Date("2026-01-30T18:30:00.000Z")).toISOString())
    .toBe("2026-02-27T18:30:00.000Z");
  const now = new Date();
  const first = await runUnstartedReimbursementReminders(undefined, now);
  expect(first).toBeGreaterThanOrEqual(2);
  expect(await runUnstartedReimbursementReminders(undefined, now)).toBe(0);
  const rows = await prisma.notificationOutbox.findMany({
    where: { eventKey: { startsWith: `procurement:reimbursement-start:${reminderOrderId}:` } },
  });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ channel: "procurement", botKind: "notification", type: "scheduled_reminder" });
  expect(JSON.parse(rows[0].payload)).toMatchObject({
    kind: "scheduled_reminder", expectedStatus: "PURCHASE_APPROVED", orderId: reminderOrderId,
  });
  expect(await runUnstartedReimbursementReminders(undefined, new Date(now.getTime() + 24 * 60 * 60 * 1000)))
    .toBeGreaterThanOrEqual(2);
});

test("列表按状态筛选，申请人发起报销后管理员可关闭", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await loginAsNormalUser(context, baseURL, normalAuth);
  await page.goto("/procurement/list?status=PURCHASE_APPROVED", { waitUntil: "networkidle" });
  await expect(page.getByRole("table", { name: "采购订单" }).getByText(orderNo)).toBeVisible();
  await expect(page.getByLabel("订单状态")).toHaveValue("PURCHASE_APPROVED");
  await page.getByLabel("订单状态").selectOption("REJECTED");
  await page.getByRole("button", { name: "筛选" }).click();
  await expect(page).toHaveURL(/status=REJECTED/);
  await expect(page.getByText(orderNo)).toHaveCount(0);
  await page.goto(`/procurement/${pendingPurchaseOrderId}`, { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "发起报销" })).toHaveCount(0);
  expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: pendingPurchaseOrderId } })).reimbursementStartedAt).toBeNull();
  await page.goto(`/procurement/${orderId}`, { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "关闭报销" })).toHaveCount(0);
  await page.getByRole("button", { name: "发起报销", exact: true }).click();
  await expect(page.getByRole("button", { name: "确认发起报销" })).toBeDisabled();
  await page.getByRole("combobox", { name: "报销员", exact: true }).fill(normalAuth.name);
  await page.getByRole("option", { name: `${normalAuth.name}（自己）`, exact: true }).click();
  await page.getByRole("button", { name: "确认发起报销" }).click();
  await expect.poll(async () => (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: orderId } })).status)
    .toBe("PENDING_APPLICANT_DOCS");
  expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: orderId } })).reimbursementAccountId)
    .toBe((await prisma.user.findUniqueOrThrow({ where: { openId: normalAuth.openId } })).accountId);
  for (const width of [393, 360]) {
    await page.setViewportSize({ width, height: 851 });
    await page.getByRole("button", { name: "更换报销员" }).click();
    await expect(page.getByRole("combobox", { name: "报销员", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await expectHealthyPage(page);

  await context.clearCookies();
  await loginAsAdminUser(context, baseURL);
  await page.goto(`/procurement/${reminderOrderId}`, { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "发起报销" })).toHaveCount(0);
  await page.goto(`/procurement/${orderId}`, { waitUntil: "networkidle" });
  await expect(page.getByRole("button", { name: "更换报销员" })).toHaveCount(0);
  await page.getByRole("button", { name: "关闭报销" }).click();
  await page.getByLabel("关闭原因").fill("该笔采购不再申请报销");
  await expect(page.getByRole("button", { name: "确认关闭", exact: true })).toBeDisabled();
  await page.getByRole("radio", { name: "关闭但不计入支出" }).check();
  await page.getByRole("button", { name: "确认关闭" }).click();
  await expect.poll(async () => (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: orderId } })).status)
    .toBe("REIMBURSEMENT_CLOSED");
  const closed = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: orderId } });
  expect(closed.reimbursementClosedAt).toBeInstanceOf(Date);
  expect(closed.reimbursementClosedCountsAsCompleted).toBe(false);
  expect(await prisma.purchaseOrder.count({ where: { ...procurementSummaryWhere(), id: orderId } })).toBe(0);
  expect(closed.reimbursementClosedReason).toBe("该笔采购不再申请报销");
  expect(await prisma.notificationOutbox.count({
    where: { eventKey: { startsWith: `procurement:order:${orderId}:REIMBURSEMENT_CLOSED:` } },
  })).toBe(1);
  await page.goto(`/procurement/${reminderOrderId}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "关闭报销", exact: true }).click();
  await page.getByLabel("关闭原因").fill("支出已发生，关闭并计入统计");
  await page.getByRole("radio", { name: "计入已完成支出", exact: true }).check();
  await page.getByRole("button", { name: "确认关闭", exact: true }).click();
  await expect.poll(async () => (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: reminderOrderId } })).status).toBe("REIMBURSEMENT_CLOSED");
  const counted = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: reminderOrderId } });
  expect(counted.reimbursementClosedCountsAsCompleted).toBe(true);
  expect(counted.receiptConfirmedAt).toBeNull();
  expect(await prisma.purchaseOrder.count({ where: { ...procurementSummaryWhere(), id: reminderOrderId } })).toBe(1);
  expect(await prisma.domainAuditEvent.count({ where: { entityId: reminderOrderId, action: "procurement.reimbursement.closed" } })).toBe(1);
  const closeMessage = await prisma.notificationOutbox.findFirstOrThrow({ where: { eventKey: { startsWith: `procurement:order:${reminderOrderId}:REIMBURSEMENT_CLOSED:` } } });
  expect(closeMessage.payload).toContain("计入已完成支出");
  const exported = await getSummaryExportRows("重装");
  expect(exported.some((row) => row.orderId === reminderOrderId)).toBe(true);
  expect(exported.some((row) => row.orderId === orderId)).toBe(false);
  const priorReminders = await prisma.notificationOutbox.count({
    where: { eventKey: { startsWith: `procurement:reimbursement-start:${orderId}:` } },
  });
  await runUnstartedReimbursementReminders(undefined, new Date(Date.now() + 3 * 24 * 60 * 60 * 1000));
  expect(await prisma.notificationOutbox.count({
    where: { eventKey: { startsWith: `procurement:reimbursement-start:${orderId}:` } },
  })).toBe(priorReminders);
  await expectHealthyPage(page);

  for (const width of [393, 360]) {
    await page.setViewportSize({ width, height: 851 });
    await page.goto(`/procurement/${orderId}`, { waitUntil: "networkidle" });
    await expect(page.getByText("报销关闭原因：该笔采购不再申请报销")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expectHealthyPage(page);
    await page.goto("/procurement/list?status=REIMBURSEMENT_CLOSED", { waitUntil: "networkidle" });
    await expect(page.getByLabel("订单状态")).toHaveValue("REIMBURSEMENT_CLOSED");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expectHealthyPage(page);
  }
});


test("确认收款满自然月后每日催办，并发去重且完成后停止", async () => {
  const initiator = await prisma.user.findUniqueOrThrow({ where: { openId: normalAuth.openId } });
  const enteredAt = new Date("2026-01-30T18:30:00.000Z");
  const dueAt = new Date("2026-02-27T18:30:00.000Z");
  const order = await prisma.purchaseOrder.create({ data: {
    orderNo: `PW-RECEIPT-REMINDER-${Date.now()}`,
    initiatorId: initiator.id, initiatorName: normalAuth.name,
    team: "重装", techGroup: "电控", totalPrice: 119,
    status: "PENDING_APPLICANT_CONFIRM", statusEnteredAt: enteredAt,
  } });
  const count = () => prisma.notificationOutbox.count({ where: {
    eventKey: { startsWith: `procurement:stale:${order.id}:` },
  } });
  await runProcurementStaleReminders(undefined, new Date(dueAt.getTime() - 1));
  expect(await count()).toBe(0);
  await Promise.all([
    runProcurementStaleReminders(undefined, dueAt),
    runProcurementStaleReminders(undefined, dueAt),
  ]);
  expect(await count()).toBe(1);
  await runProcurementStaleReminders(undefined, new Date(dueAt.getTime() + 1 * 3600000));
  expect(await count()).toBe(1);
  await runProcurementStaleReminders(undefined, new Date(dueAt.getTime() + 23 * 3600000));
  expect(await count()).toBe(2);
  await prisma.purchaseOrder.update({ where: { id: order.id }, data: { status: "COMPLETED" } });
  await runProcurementStaleReminders(undefined, new Date(dueAt.getTime() + 48 * 3600000));
  expect(await count()).toBe(2);
});
