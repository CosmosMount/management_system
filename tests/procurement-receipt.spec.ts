// @playwright-project node-db
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { resolveFeishuIdentityForUser } from "../lib/project-management/identity";
import { confirmProcurementByOpenId } from "../lib/procurement-confirm-by-open-id";
import { getProcurementPendingOrders } from "../lib/procurement-pending-orders";

const orderIds: string[] = [];
const adminAccountIds: string[] = [];

test.afterEach(async () => {
  const ids = orderIds.splice(0);
  if (ids.length) {
    await prisma.notificationOutbox.deleteMany({ where: { OR: ids.map((id) => ({ eventKey: { startsWith: `procurement:order:${id}:` } })) } });
    await prisma.purchaseOrder.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.systemRoleAssignment.deleteMany({ where: { accountId: { in: adminAccountIds.splice(0) } } });
});

async function fixture() {
  const owner = await resolveFeishuIdentityForUser({ openId: `ou_receipt_${randomUUID()}`, name: "收款采购人" });
  const other = await resolveFeishuIdentityForUser({ openId: `ou_receipt_other_${randomUUID()}`, name: "其他报销员" });
  const order = await prisma.purchaseOrder.create({ data: {
    orderNo: `RECEIPT-${randomUUID()}`, initiatorId: owner.reimbursementUser.id, initiatorName: "收款采购人",
    team: "英雄", techGroup: "电控", totalPrice: 123.45, status: "PENDING_APPLICANT_CONFIRM",
    reimbursementAccountId: other.account.id, invoicePaths: '["/uploads/receipt-invoice.png"]',
    listDocPath: "/uploads/receipt-list.docx", screenshotPath: "/uploads/receipt-screenshot.png",
  } });
  orderIds.push(order.id);
  return { owner, other, order };
}

test("只有在职采购人明确确认到账后才能完成，报销员和管理员不能代确认", async () => {
  const { owner, other, order } = await fixture();
  await expect(confirmProcurementByOpenId(owner.reimbursementUser.openId, order.id)).rejects.toThrow("请确认已收到全部报销款");
  await expect(confirmProcurementByOpenId(owner.reimbursementUser.openId, order.id, true, order.totalPrice + 1)).rejects.toThrow("报销金额已更新");
  await expect(confirmProcurementByOpenId(other.reimbursementUser.openId, order.id, true, order.totalPrice)).rejects.toThrow("只有采购人可以确认收款");
  await prisma.systemRoleAssignment.create({ data: { accountId: other.account.id, role: "SUPER_ADMINISTRATOR" } });
  adminAccountIds.push(other.account.id);
  await expect(confirmProcurementByOpenId(other.reimbursementUser.openId, order.id, true, order.totalPrice)).rejects.toThrow("只有采购人可以确认收款");
  await prisma.person.update({ where: { id: owner.person.id }, data: { status: "INACTIVE" } });
  await expect(confirmProcurementByOpenId(owner.reimbursementUser.openId, order.id, true, order.totalPrice)).rejects.toThrow("人员已停用");
  expect(await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "PENDING_APPLICANT_CONFIRM", receiptConfirmedAt: null });
  expect(await prisma.domainAuditEvent.count({ where: { entityId: order.id } })).toBe(0);
});

test("自己报销仍需收款确认，并发及重复确认只记录一次时间、审计和完成通知", async () => {
  const { owner, order } = await fixture();
  const openId = owner.reimbursementUser.openId;
  await prisma.purchaseOrder.update({ where: { id: order.id }, data: { reimbursementAccountId: owner.account.id } });
  expect((await getProcurementPendingOrders({ userOpenId: openId, roles: [] })).map((o) => o.id)).toContain(order.id);
  await Promise.all([confirmProcurementByOpenId(openId, order.id, true, order.totalPrice), confirmProcurementByOpenId(openId, order.id, true, order.totalPrice)]);
  const saved = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } });
  expect(saved).toMatchObject({ status: "COMPLETED", receiptConfirmedAt: expect.any(Date) });
  await confirmProcurementByOpenId(openId, order.id, true, order.totalPrice);
  expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).receiptConfirmedAt).toEqual(saved.receiptConfirmedAt);
  expect((await getProcurementPendingOrders({ userOpenId: openId, roles: [] })).map((o) => o.id)).not.toContain(order.id);
  const events = await prisma.domainAuditEvent.findMany({ where: { entityId: order.id, action: "procurement.receipt.confirmed" } });
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ actorAccountId: owner.account.id, source: "WEB", after: { status: "COMPLETED", receiptConfirmedAt: saved.receiptConfirmedAt!.toISOString(), amount: 123.45 } });
  const messages = await prisma.notificationOutbox.findMany({ where: { eventKey: { startsWith: `procurement:order:${order.id}:COMPLETED:` } } });
  expect(messages).toHaveLength(1);
  expect(messages[0].botKind).toBe("notification");
  expect(JSON.parse(messages[0].payload).order).toMatchObject({ operatorName: "收款采购人", actionSummary: "采购人已确认收到全部报销款，报销流程完成" });
});

test("缺少凭证或不在待收款状态不能完成，历史完成订单不补造收款记录", async () => {
  const { owner, order } = await fixture();
  const openId = owner.reimbursementUser.openId;
  await prisma.purchaseOrder.update({ where: { id: order.id }, data: { screenshotPath: null } });
  await expect(confirmProcurementByOpenId(openId, order.id, true, order.totalPrice)).rejects.toThrow("凭证不完整");
  for (const status of ["DRAFT", "PENDING_FINANCE_REVIEW", "REIMBURSEMENT_CLOSED", "COMPLETED"] as const) {
    await prisma.purchaseOrder.update({ where: { id: order.id }, data: { status, screenshotPath: order.screenshotPath } });
    await expect(confirmProcurementByOpenId(openId, order.id, true, order.totalPrice)).rejects.toThrow("当前状态不能确认收款");
  }
  expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).receiptConfirmedAt).toBeNull();
  expect(await prisma.domainAuditEvent.count({ where: { entityId: order.id } })).toBe(0);
});

test("完成通知写入失败时收款状态、时间与审计整体回滚", async () => {
  const { owner, order } = await fixture();
  const functionName = `test_receipt_${randomUUID().replaceAll("-", "")}`;
  const triggerName = `test_receipt_${randomUUID().replaceAll("-", "")}`;
  await prisma.$executeRaw(Prisma.sql`
    CREATE FUNCTION ${Prisma.raw(`"${functionName}"`)}() RETURNS trigger AS $$
    BEGIN
      IF NEW."eventKey" LIKE 'procurement:order:%:COMPLETED:%' THEN
        RAISE EXCEPTION 'injected receipt outbox failure';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `);
  try {
    await prisma.$executeRaw(Prisma.sql`
      CREATE TRIGGER ${Prisma.raw(`"${triggerName}"`)} BEFORE INSERT ON "NotificationOutbox"
      FOR EACH ROW EXECUTE FUNCTION ${Prisma.raw(`"${functionName}"`)}()
    `);
    await expect(confirmProcurementByOpenId(owner.reimbursementUser.openId, order.id, true, order.totalPrice)).rejects.toThrow("确认收款失败，请稍后重试");
    expect(await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ status: "PENDING_APPLICANT_CONFIRM", receiptConfirmedAt: null });
    expect(await prisma.domainAuditEvent.count({ where: { entityId: order.id } })).toBe(0);
    expect(await prisma.notificationOutbox.count({ where: { eventKey: { startsWith: `procurement:order:${order.id}:` } } })).toBe(0);
  } finally {
    await prisma.$executeRaw(Prisma.sql`DROP TRIGGER IF EXISTS ${Prisma.raw(`"${triggerName}"`)} ON "NotificationOutbox"`);
    await prisma.$executeRaw(Prisma.sql`DROP FUNCTION ${Prisma.raw(`"${functionName}"`)}()`);
  }
  await expect(confirmProcurementByOpenId(owner.reimbursementUser.openId, order.id, true, order.totalPrice)).resolves.toMatchObject({ message: "已确认收款，报销流程完成" });
});
