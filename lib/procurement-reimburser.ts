import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { lockActiveProcurementUserTx, lockFeishuContactSyncTx } from "@/lib/active-account";
import { createDomainAuditEventTx } from "@/lib/project-management/audit";
import { enqueueOrderNotificationTx, orderNotificationEventKey } from "@/lib/notification-producers/procurement";
import { mapOrderItems } from "@/lib/procurement-notification-contract";
import { stepTimerResetFields } from "@/lib/order-step-timer";
import type { NotificationContext } from "@/lib/app-origin";

export const reimbursementAccountSelect = {
  reimbursementUser: { select: { openId: true, name: true } },
  person: { select: { status: true } },
} as const;

export const reimburserInputSchema = z.object({
  orderId: z.string().uuid("订单参数无效"),
  accountId: z.string().uuid("请选择报销员"),
  expectedUpdatedAt: z.iso.datetime({ message: "订单版本无效，请刷新后重试" }),
  start: z.boolean(),
});
export type ReimburserInput = z.infer<typeof reimburserInputSchema>;

/** Assignment, workflow state, audit and outbox must commit together. */
export async function saveProcurementReimburser(openId: string, input: ReimburserInput, context?: NotificationContext) {
  const parsed = reimburserInputSchema.safeParse(input);
  if (!parsed.success) throw new Error("请选择报销员并确认订单信息有效");
  const { orderId, accountId, expectedUpdatedAt, start } = parsed.data;
  return prisma.$transaction(async (tx) => {
    // Match account-management/contact-sync lock order before locking either person.
    await lockFeishuContactSyncTx(tx);
    await lockActiveProcurementUserTx(tx, openId);
    const order = await tx.purchaseOrder.findUnique({
      where: { id: orderId }, include: { initiator: true, items: true },
    });
    if (!order) throw new Error("订单不存在");
    if (order.initiator.openId !== openId) throw new Error("只有采购人可以指定报销员");
    if (start ? order.status !== "PURCHASE_APPROVED" || !order.purchaseApprovedAt
      : !["PENDING_APPLICANT_DOCS", "PENDING_FINANCE_REVIEW"].includes(order.status)) {
      throw new Error("当前状态不能指定报销员");
    }
    if (order.updatedAt.toISOString() !== expectedUpdatedAt) throw new Error("订单已更新，请刷新后重试");
    const target = await tx.account.findUnique({ where: { id: accountId }, select: reimbursementAccountSelect });
    if (target?.person?.status !== "ACTIVE" || !target.reimbursementUser?.openId) {
      throw new Error("请选择有效的在职报销员");
    }
    await lockActiveProcurementUserTx(tx, target.reimbursementUser.openId);
    if (!start && order.reimbursementAccountId === accountId) return { id: orderId };
    const changed = await tx.purchaseOrder.updateMany({
      where: { id: orderId, status: order.status, updatedAt: new Date(expectedUpdatedAt) },
      data: {
        reimbursementAccountId: accountId,
        updatedAt: new Date(Math.max(Date.now(), order.updatedAt.getTime() + 1)),
        ...(start ? { status: "PENDING_APPLICANT_DOCS", reimbursementStartedAt: new Date(), ...stepTimerResetFields() } : {}),
      },
    });
    if (changed.count !== 1) throw new Error("订单已更新，请刷新后重试");
    const updated = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId } });
    await createDomainAuditEventTx(tx, {
      actorAccountId: order.initiator.accountId,
      action: "procurement.reimburser.assigned", entityType: "PurchaseOrder", entityId: orderId,
      before: { reimbursementAccountId: order.reimbursementAccountId, status: order.status },
      after: { reimbursementAccountId: accountId, status: updated.status },
      reason: start ? "采购人发起报销并指定报销员" : "采购人指定报销员",
    });
    if (start || updated.status === "PENDING_FINANCE_REVIEW") {
      await enqueueOrderNotificationTx(tx,
        start ? orderNotificationEventKey(updated) : `procurement:reimburser:${orderId}:${updated.updatedAt.toISOString()}`,
        {
          id: updated.id, orderNo: updated.orderNo, initiatorName: updated.initiatorName,
          totalPrice: updated.totalPrice, status: updated.status, statusEnteredAt: updated.statusEnteredAt,
          team: updated.team, techGroup: updated.techGroup, items: mapOrderItems(order.items),
          operatorName: order.initiator.name,
          actionSummary: start
            ? `已发起报销，指定报销员为${target.reimbursementUser.name}，请采购人上传发票和实物照片`
            : `已指定${target.reimbursementUser.name}为报销员，请处理该订单报销资料`,
        }, context);
    }
    return { id: orderId };
  });
}

export async function collectReimburserOpenIds(orderId: string): Promise<string[]> {
  const order = await prisma.purchaseOrder.findUnique({
    where: { id: orderId }, select: { reimbursementAccount: { select: reimbursementAccountSelect } },
  });
  const account = order?.reimbursementAccount;
  return account?.person?.status === "ACTIVE" && account.reimbursementUser?.openId
    ? [account.reimbursementUser.openId] : [];
}
