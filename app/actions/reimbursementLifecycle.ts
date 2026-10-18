"use server";

import { revalidateProcurement } from "@/lib/revalidate";
import { auth } from "@/lib/auth";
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
});

export async function startReimbursement(inputOrderId: string) {
  const session = await auth();
  if (!session?.user?.openId) throw new Error("未登录");
  const parsedOrderId = orderIdSchema.safeParse(inputOrderId);
  if (!parsedOrderId.success) throw new Error("订单参数无效");
  const orderId = parsedOrderId.data;
  const openId = session.user.openId;
  await requireActiveProcurementUser(openId);
  const context = await getNotificationContext();
  await withActionLogging({
    event: "procurement.reimbursement.start",
    module: "procurement",
    action: "startReimbursement",
    actorOpenId: openId,
    actorName: session.user.name ?? "",
    entityType: "PurchaseOrder",
    entityId: orderId,
  }, async () => prisma.$transaction(async (tx) => {
    await lockActiveProcurementUserTx(tx, openId);
    const order = await tx.purchaseOrder.findUnique({
      where: { id: orderId }, include: { items: true, initiator: { select: { openId: true } } },
    });
    if (!order) throw new Error("订单不存在");
    if (order.initiator.openId !== openId) throw new Error("只有采购申请人可以发起报销");
    if (order.status !== OrderStatus.PURCHASE_APPROVED || !order.purchaseApprovedAt) {
      throw new Error("采购尚未通过或报销流程已处理");
    }
    const changed = await tx.purchaseOrder.updateMany({
      where: { id: orderId, status: OrderStatus.PURCHASE_APPROVED },
      data: {
        status: OrderStatus.PENDING_APPLICANT_DOCS,
        reimbursementStartedAt: new Date(),
        ...stepTimerResetFields(),
      },
    });
    if (changed.count !== 1) throw new Error("订单状态已更新，请刷新后重试");
    const updated = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId } });
    await enqueueOrderNotificationTx(tx, orderNotificationEventKey(updated), {
      id: updated.id,
      orderNo: updated.orderNo,
      initiatorName: updated.initiatorName,
      totalPrice: updated.totalPrice,
      status: updated.status,
      statusEnteredAt: updated.statusEnteredAt,
      team: updated.team,
      techGroup: updated.techGroup,
      operatorName: session.user.name ?? updated.initiatorName,
      actionSummary: "已发起报销，请上传发票和实物照片",
      items: mapOrderItems(order.items),
    }, context);
  }));
  drainNotificationOutboxSoon();
  revalidateProcurement(orderId);
  return { id: orderId };
}

export async function closeReimbursement(input: { orderId: string; reason: string }) {
  const session = await auth();
  if (!session?.user?.openId) throw new Error("未登录");
  const parsed = closeSchema.safeParse(input);
  if (!parsed.success) throw new Error("请填写有效的订单和关闭原因（最多 500 字）");
  const { orderId, reason } = parsed.data;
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
      where: { id: orderId, status: order.status },
      data: {
        status: OrderStatus.REIMBURSEMENT_CLOSED,
        reimbursementClosedAt: new Date(),
        reimbursementClosedById: actor.accountId,
        reimbursementClosedReason: reason,
        ...stepTimerResetFields(),
      },
    });
    if (changed.count !== 1) throw new Error("订单状态已更新，请刷新后重试");
    const updated = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId } });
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
      actionSummary: `管理员关闭报销：${reason}`,
      items: mapOrderItems(order.items),
    }, context);
  }));
  drainNotificationOutboxSoon();
  revalidateProcurement(orderId);
  return { id: orderId };
}
