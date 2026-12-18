// @playwright-project node-db
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { resolveFeishuIdentityForUser } from "../lib/project-management/identity";
import { saveProcurementReimburser, collectReimburserOpenIds } from "../lib/procurement-reimburser";
import { assignReimbursementRole } from "../lib/account-management";
import { canUploadFinanceScreenshot, canRequestApplicantResubmit } from "../lib/permissions-client";
import { canViewFileAsset } from "../lib/file-asset-permissions";
import { collectOrderNotificationRecipientOpenIds } from "../lib/procurement-notification-recipients";
import { collectReminderRecipientOpenIds } from "../lib/procurement-reminder-recipients";
import { getProcurementPendingOrders } from "../lib/procurement-pending-orders";
import { procurementNotificationChannel } from "../lib/notification-channels/procurement";
import { ensureProcurementOrderEditableDraft } from "../lib/procurement-order-draft";

const fixtureOrderIds: string[] = [];
const fixtureAccountIds: string[] = [];

test.afterEach(async () => {
  // The global outbox runner in subsequent specs must not consume our pending events.
  const orderIds = fixtureOrderIds.splice(0);
  const accountIds = fixtureAccountIds.splice(0);
  if (orderIds.length) {
    await prisma.notificationOutbox.deleteMany({ where: { OR: orderIds.flatMap((id) => [
      { eventKey: { startsWith: `procurement:order:${id}:` } },
      { eventKey: { startsWith: `procurement:reimburser:${id}:` } },
    ]) } });
    await prisma.fileAsset.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.purchaseOrder.deleteMany({ where: { id: { in: orderIds } } });
  }
  await prisma.userRole.deleteMany({ where: { accountId: { in: accountIds } } });
  await prisma.systemRoleAssignment.deleteMany({ where: { accountId: { in: accountIds } } });
});

async function fixture() {
  const people = await Promise.all(["采购人", "自选报销员", "历史车组报销员"].map((name) =>
    resolveFeishuIdentityForUser({ openId: `ou_reimburser_${randomUUID()}`, name })));
  const [owner, assignee, oldFinance] = people;
  fixtureAccountIds.push(...people.map((person) => person.account.id));
  await prisma.userRole.create({ data: { accountId: oldFinance.account.id, openId: oldFinance.reimbursementUser.openId, role: "FINANCE", team: "重装" } });
  const order = await prisma.purchaseOrder.create({ data: {
    orderNo: `ASSIGNEE-${randomUUID()}`, initiatorId: owner.reimbursementUser.id, initiatorName: "采购人",
    team: "重装", techGroup: "电控", status: "PURCHASE_APPROVED", purchaseApprovedAt: new Date(),
  } });
  fixtureOrderIds.push(order.id);
  const save = (actor = owner, target = assignee, version = order.updatedAt, start = true) =>
    saveProcurementReimburser(actor.reimbursementUser.openId, {
      orderId: order.id, accountId: target.account.id, expectedUpdatedAt: version.toISOString(), start,
    });
  return { owner, assignee, oldFinance, order, save };
}

test("仅采购人能撤回当前版本，并发撤回只记一次审计，旧待办和通知失效", async () => {
  const { order, owner, assignee, save } = await fixture();
  const where = { id: order.id };
  const withdraw = (updatedAt: Date) => ensureProcurementOrderEditableDraft(order.id, owner.reimbursementUser.openId, updatedAt.toISOString());
  await save();
  const current = await prisma.purchaseOrder.findUniqueOrThrow({ where });
  await expect(ensureProcurementOrderEditableDraft(order.id, assignee.reimbursementUser.openId, current.updatedAt.toISOString()))
    .rejects.toThrow("当前订单不可撤回");
  await expect(withdraw(order.updatedAt)).rejects.toThrow("订单状态已更新");
  const results = await Promise.allSettled([withdraw(current.updatedAt), withdraw(current.updatedAt)]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(await prisma.purchaseOrder.findUniqueOrThrow({ where })).toMatchObject({ status: "DRAFT", reimbursementAccountId: null });
  expect(await prisma.domainAuditEvent.count({ where: { entityId: order.id, action: "procurement.order.withdrawn" } })).toBe(1);
  const message = await prisma.notificationOutbox.findFirstOrThrow({ where: { eventKey: { startsWith: `procurement:order:${order.id}:` } } });
  expect(await procurementNotificationChannel.resolveRecipientPlan(message)).toMatchObject({ openIds: [], cancelReason: expect.any(String) });
  const pending = await getProcurementPendingOrders({ userOpenId: owner.reimbursementUser.openId, roles: [] });
  expect(pending.map((entry) => entry.id)).not.toContain(order.id);
});

test("已提交凭证的订单即使退回重传也不可撤回，终态不可撤回", async () => {
  const { order, owner } = await fixture();
  const where = { id: order.id };
  for (const status of ["PENDING_FINANCE_REVIEW", "PENDING_APPLICANT_CONFIRM", "PENDING_APPLICANT_DOCS", "REJECTED", "REIMBURSEMENT_CLOSED", "COMPLETED"] as const) {
    const current = await prisma.purchaseOrder.update({ where, data: { status, invoicePath: "/uploads/legacy-invoice.pdf" } });
    await expect(ensureProcurementOrderEditableDraft(order.id, owner.reimbursementUser.openId, current.updatedAt.toISOString()))
      .rejects.toThrow("当前订单不可撤回");
    expect(await prisma.purchaseOrder.findUniqueOrThrow({ where })).toEqual(current);
  }
  expect(await prisma.domainAuditEvent.count({ where: { entityId: order.id } })).toBe(0);
});

test("只有采购人可以指定在职成员，允许自己且不自动回退到车组角色", async () => {
  const f = await fixture();
  expect(await collectReimburserOpenIds(f.order.id)).toEqual([]);
  await prisma.systemRoleAssignment.create({ data: { accountId: f.oldFinance.account.id, role: "SUPER_ADMINISTRATOR" } });
  await expect(f.save(f.oldFinance)).rejects.toThrow("只有采购人可以指定报销员");
  await expect(assignReimbursementRole(f.oldFinance.account.id, {
    targetAccountId: f.assignee.account.id, role: "FINANCE", team: "重装", techGroup: "",
  })).rejects.toThrow("报销员由采购人在订单中自行指定");
  await prisma.person.update({ where: { id: f.assignee.person.id }, data: { status: "INACTIVE" } });
  await expect(f.save()).rejects.toThrow("请选择有效的在职报销员");
  await expect(saveProcurementReimburser(f.owner.reimbursementUser.openId, {
    orderId: f.order.id, accountId: "", expectedUpdatedAt: f.order.updatedAt.toISOString(), start: true,
  })).rejects.toThrow("请选择报销员");
  await f.save(f.owner, f.owner);
  const saved = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: f.order.id } });
  expect(saved).toMatchObject({ status: "PENDING_APPLICANT_DOCS", reimbursementAccountId: f.owner.account.id, reimbursementStartedAt: expect.any(Date) });
  const audit = await prisma.domainAuditEvent.findFirstOrThrow({ where: { entityId: saved.id, action: "procurement.reimburser.assigned" } });
  expect(audit.actorAccountId).toBe(f.owner.account.id);
  expect(audit.after).toEqual({ reimbursementAccountId: f.owner.account.id, status: "PENDING_APPLICANT_DOCS" });
  await expect(f.save()).rejects.toThrow("当前状态不能指定报销员");
  expect(await prisma.domainAuditEvent.count({ where: { entityId: saved.id } })).toBe(1);
});

test("自选人员获得待办、附件、上传和退回权限，通知与催办只找当前指定人", async () => {
  const f = await fixture();
  await f.save();
  const order = await prisma.purchaseOrder.update({ where: { id: f.order.id }, data: { status: "PENDING_FINANCE_REVIEW" } });
  const openId = f.assignee.reimbursementUser.openId;
  const scope = { team: order.team, techGroup: order.techGroup, reimbursementOpenId: openId };
  const financeRoles = [{ role: "FINANCE" as const, team: "重装", techGroup: "" }];
  for (const canHandle of [canUploadFinanceScreenshot, canRequestApplicantResubmit]) {
    expect(canHandle(order.status, [], scope, openId)).toBe(true);
    expect(canHandle(order.status, financeRoles, scope, f.oldFinance.reimbursementUser.openId)).toBe(false);
    expect(canHandle(order.status, [], scope, f.owner.reimbursementUser.openId)).toBe(false);
  }
  const asset = await prisma.fileAsset.create({ data: {
    kind: "ORDER_ATTACHMENT", orderId: order.id, publicPath: `/uploads/${order.id}/invoice.pdf`,
    storagePath: `${order.id}/invoice.pdf`, mimeType: "application/pdf", size: 1,
    ownerOpenId: openId,
  } });
  expect(await canViewFileAsset({ asset, userOpenId: openId, roles: [] })).toBe(true);
  expect(await canViewFileAsset({ asset, userOpenId: f.oldFinance.reimbursementUser.openId, roles: financeRoles })).toBe(false);
  expect((await getProcurementPendingOrders({ userOpenId: openId, roles: [] })).map((o) => o.id)).toContain(order.id);
  expect((await getProcurementPendingOrders({ userOpenId: f.oldFinance.reimbursementUser.openId, roles: financeRoles })).map((o) => o.id)).not.toContain(order.id);
  expect(await collectOrderNotificationRecipientOpenIds(order)).toEqual([openId]);
  expect(await collectReminderRecipientOpenIds(order)).toEqual([openId]);
  await f.save(f.owner, f.owner, order.updatedAt, false);
  const row = await prisma.notificationOutbox.findFirstOrThrow({ where: { eventKey: { startsWith: `procurement:reimburser:${order.id}:` } } });
  expect(JSON.parse(row.payload)).toMatchObject({ expectedReimbursementAccountId: f.owner.account.id, order: { operatorName: "采购人" } });
  expect(await procurementNotificationChannel.resolveRecipientPlan(row)).toMatchObject({ directOpenIds: [f.owner.reimbursementUser.openId] });
  await expect(procurementNotificationChannel.sendToRecipient(row, openId)).rejects.toThrow("收件人不再是采购人指定的报销员");
  expect(await canViewFileAsset({ asset, userOpenId: openId, roles: [] })).toBe(false);
  const current = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } });
  await f.save(f.owner, f.assignee, current.updatedAt, false);
  expect(await procurementNotificationChannel.resolveRecipientPlan(row)).toMatchObject({ openIds: [], cancelReason: expect.any(String) });
  await prisma.person.update({ where: { id: f.assignee.person.id }, data: { status: "INACTIVE" } });
  expect(await collectOrderNotificationRecipientOpenIds(order)).toEqual([]);
  expect(await canViewFileAsset({ asset, userOpenId: openId, roles: [] })).toBe(false);
});

test("历史未指定订单可补选；并发更换仅一次成功且终态不再允许更换", async () => {
  const f = await fixture();
  const order = await prisma.purchaseOrder.update({ where: { id: f.order.id }, data: { status: "PENDING_FINANCE_REVIEW" } });
  const results = await Promise.allSettled([
    f.save(f.owner, f.owner, order.updatedAt, false), f.save(f.owner, f.assignee, order.updatedAt, false),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await prisma.domainAuditEvent.count({ where: { entityId: order.id } })).toBe(1);
  expect(await prisma.notificationOutbox.count({ where: { eventKey: { startsWith: `procurement:reimburser:${order.id}:` } } })).toBe(1);
  for (const status of ["PENDING_APPLICANT_CONFIRM", "COMPLETED", "REIMBURSEMENT_CLOSED", "TEACHER_REVIEW", "DRAFT"] as const) {
    const current = await prisma.purchaseOrder.update({ where: { id: order.id }, data: { status } });
    await expect(f.save(f.owner, f.assignee, current.updatedAt, false)).rejects.toThrow("当前状态不能指定报销员");
  }
});
