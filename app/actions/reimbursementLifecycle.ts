"use server";

import { revalidateProcurement } from "@/lib/revalidate";
import { auth } from "@/lib/auth";
import { reimburserInputSchema, saveProcurementReimburser, type ReimburserInput } from "@/lib/procurement-reimburser";
import { OrderStatus } from "@prisma/client";
import { z } from "zod";
import { lockActiveProcurementUserTx, requireActiveProcurementUser } from "@/lib/active-account";
import { drainNotificationOutboxSoon } from "@/lib/notification-delivery";
import { enqueueOrderNotificationTx, orderNotificationEventKey } from "@/lib/notification-producers/procurement";
import { stepTimerResetFields } from "@/lib/order-step-timer";
import { prisma } from "@/lib/prisma";
import { mapOrderItems } from "@/lib/procurement-notification-contract";
import { getNotificationContext } from "@/lib/request-origin";
import { isSuperAdmin } from "@/lib/permissions";
import { withActionLogging } from "@/lib/logger";

const orderIdSchema = z.string().uuid();
const closeSchema = z.object({
  orderId: orderIdSchema,
  reason: z.string().trim().min(1, "请填写关闭原因").max(500),
  countsAsCompleted: z.boolean(),
});

export async function saveReimbursementAssignee(input: ReimburserInput) {
  const session = await auth();
  if (!session?.user?.openId) throw new Error("未登录");
  const parsed = reimburserInputSchema.safeParse(input);
  if (!parsed.success) throw new Error("请选择报销员并确认订单信息有效");
  const context = await getNotificationContext();
  const result = await withActionLogging({
    event: parsed.data.start ? "procurement.reimbursement.start" : "procurement.reimburser.assign",
    module: "procurement", action: "saveReimbursementAssignee",
    actorOpenId: session.user.openId, actorName: session.user.name ?? "",
    entityType: "PurchaseOrder", entityId: parsed.data.orderId,
  }, () => saveProcurementReimburser(session.user.openId, parsed.data, context));
  drainNotificationOutboxSoon();
  revalidateProcurement(result.id);
  return result;
}

export async function searchReimbursementAssignees(input: { orderId: string; query?: string; offset?: number; ids?: string[] }) {
  const session = await auth();
  if (!session?.user?.openId) throw new Error("未登录");
  await requireActiveProcurementUser(session.user.openId);
  const parsed = z.object({
    orderId: z.string().uuid(), query: z.string().trim().max(100).default(""),
    offset: z.number().int().min(0).max(100000).default(0), ids: z.array(z.string().uuid()).max(1).optional(),
  }).safeParse(input);
  if (!parsed.success) throw new Error("查询参数无效");
  const { orderId, query, offset, ids } = parsed.data;
  const order = await prisma.purchaseOrder.findUnique({ where: { id: orderId }, include: { initiator: true } });
  if (!order || order.initiator.openId !== session.user.openId) throw new Error("只有采购人可以指定报销员");
  const users = await prisma.user.findMany({
    where: {
      ...(ids ? { accountId: { in: ids } } : { name: { contains: query, mode: "insensitive" } }),
      account: { person: { status: "ACTIVE" }, identities: { some: { provider: "FEISHU", tenantId: "default", openId: { not: null } } } },
    },
    select: { accountId: true, name: true, openId: true },
    orderBy: [{ name: "asc" }, { id: "asc" }], skip: offset, take: 51,
  });
  return { items: users.slice(0, 50).map((user) => ({
    id: user.accountId!, name: user.name, isSelf: user.openId === session.user.openId,
  })), hasMore: users.length > 50 };
}

export async function closeReimbursement(input: { orderId: string; reason: string; countsAsCompleted: boolean }) {
  const session = await auth();
  if (!session?.user?.openId) throw new Error("未登录");
  const parsed = closeSchema.safeParse(input);
  if (!parsed.success) throw new Error("请选择关闭后的支出统计方式，并填写有效的订单和关闭原因（最多 500 字）");
  const { orderId, reason, countsAsCompleted } = parsed.data;
  const openId = session.user.openId;
  await requireActiveProcurementUser(openId);
  if (!(await isSuperAdmin(openId))) throw new Error("只有超级管理员可以关闭报销");
  const context = await getNotificationContext();
  await withActionLogging({
    event: "procurement.reimbursement.close",
    module: "procurement",
    action: "closeReimbursement",
    actorOpenId: openId,
    actorName: session.user.name ?? "",
    entityType: "PurchaseOrder",
    entityId: orderId,
  }, async () => prisma.$transaction(async (tx) => {
    await lockActiveProcurementUserTx(tx, openId);
    const actor = await tx.user.findUnique({ where: { openId }, select: { accountId: true, name: true } });
    if (!actor?.accountId) throw new Error("当前账号未关联统一账号");
    const role = await tx.systemRoleAssignment.findFirst({
      where: { accountId: actor.accountId, role: "SUPER_ADMINISTRATOR", revokedAt: null, team: "", techGroup: "" },
      select: { id: true },
    });
    if (!role) throw new Error("只有超级管理员可以关闭报销");
    const order = await tx.purchaseOrder.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!order) throw new Error("订单不存在");
    const closeable: OrderStatus[] = [
      OrderStatus.PURCHASE_APPROVED,
      OrderStatus.PENDING_APPLICANT_DOCS,
      OrderStatus.PENDING_FINANCE_REVIEW,
      OrderStatus.PENDING_APPLICANT_CONFIRM,
    ];
    if (!closeable.includes(order.status)) throw new Error("当前订单没有可关闭的报销流程");
    const changed = await tx.purchaseOrder.updateMany({
      where: { id: orderId, status: order.status, updatedAt: order.updatedAt },
      data: {
        status: OrderStatus.REIMBURSEMENT_CLOSED,
        reimbursementClosedAt: new Date(),
        reimbursementClosedById: actor.accountId,
        reimbursementClosedReason: reason,
        reimbursementClosedCountsAsCompleted: countsAsCompleted,
        ...stepTimerResetFields(),
      },
    });
    if (changed.count !== 1) throw new Error("订单状态已更新，请刷新后重试");
    const updated = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId } });
    await tx.domainAuditEvent.create({ data: {
      actorAccountId: actor.accountId, action: "procurement.reimbursement.closed",
      entityType: "PurchaseOrder", entityId: orderId,
      before: { status: order.status },
      after: { status: updated.status, countsAsCompleted }, reason,
    } });
    await enqueueOrderNotificationTx(tx, orderNotificationEventKey(updated), {
      id: updated.id,
      orderNo: updated.orderNo,
      initiatorName: updated.initiatorName,
      totalPrice: updated.totalPrice,
      status: updated.status,
      statusEnteredAt: updated.statusEnteredAt,
      team: updated.team,
      techGroup: updated.techGroup,
      operatorName: actor.name,
      actionSummary: `管理员关闭报销（${countsAsCompleted ? "计入已完成支出" : "不计入支出"}）：${reason}`,
      items: mapOrderItems(order.items),
    }, context);
  }));
  drainNotificationOutboxSoon();
  revalidateProcurement(orderId);
  return { id: orderId };
}
