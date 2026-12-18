import { OrderStatus } from "@prisma/client";
import { z } from "zod";
import { clearProcurementRejectionFields } from "@/lib/procurement-rejection";
import { stepTimerResetFields } from "@/lib/order-step-timer";
import { canWithdrawProcurementOrder } from "@/lib/permissions-client";
import { prisma } from "@/lib/prisma";
import { lockActiveProcurementUserTx } from "@/lib/active-account";
import { createDomainAuditEventTx } from "@/lib/project-management/audit";

export function procurementWithdrawToDraftFields() {
  return {
    status: OrderStatus.DRAFT,
    purchaseApprovedAt: null,
    reimbursementStartedAt: null,
    reimbursementAccountId: null,
    teamApproved: false,
    techGroupApproved: false,
    teamApproverAccountId: null,
    teamApproverOpenId: null,
    techGroupApproverAccountId: null,
    techGroupApproverOpenId: null,
    ...stepTimerResetFields(),
  };
}

/** 草稿/退回后重新提交进入管理审核 */
export function procurementResubmitFields() {
  return {
    status: OrderStatus.MANAGEMENT_REVIEW,
    purchaseApprovalRound: { increment: 1 },
    teamApproved: false,
    techGroupApproved: false,
    teamApproverAccountId: null,
    teamApproverOpenId: null,
    techGroupApproverAccountId: null,
    techGroupApproverOpenId: null,
    ...clearProcurementRejectionFields(),
    ...stepTimerResetFields(),
  };
}

const withdrawSchema = z.object({ orderId: z.string().uuid(), expectedUpdatedAt: z.iso.datetime() });

export async function ensureProcurementOrderEditableDraft(
  orderId: string,
  userOpenId: string,
  expectedUpdatedAt: string,
) {
  if (!withdrawSchema.safeParse({ orderId, expectedUpdatedAt }).success) {
    throw new Error("订单信息无效，请刷新后重试");
  }
  return prisma.$transaction(async (tx) => {
    await lockActiveProcurementUserTx(tx, userOpenId);
    const order = await tx.purchaseOrder.findUnique({
      where: { id: orderId },
      include: { initiator: { select: { openId: true, accountId: true } } },
    });
    if (!order || !canWithdrawProcurementOrder(order, userOpenId)) {
      throw new Error("当前订单不可撤回");
    }
    const draft = procurementWithdrawToDraftFields();
    const updated = await tx.purchaseOrder.updateMany({
      where: { id: orderId, initiatorId: order.initiatorId, status: order.status, updatedAt: new Date(expectedUpdatedAt) },
      data: draft,
    });
    if (updated.count !== 1) throw new Error("订单状态已更新，请刷新后重试");
    await createDomainAuditEventTx(tx, {
      actorAccountId: order.initiator.accountId,
      action: "procurement.order.withdrawn",
      entityType: "PurchaseOrder",
      entityId: orderId,
      before: {
        status: order.status, purchaseApprovalRound: order.purchaseApprovalRound,
        purchaseApprovedAt: order.purchaseApprovedAt?.toISOString() ?? null,
        reimbursementStartedAt: order.reimbursementStartedAt?.toISOString() ?? null,
        reimbursementAccountId: order.reimbursementAccountId,
      },
      after: { status: OrderStatus.DRAFT },
      reason: "采购人撤回订单重新编辑",
    });
    return {
      id: orderId, orderNo: order.orderNo, initiatorName: order.initiatorName,
      team: order.team, techGroup: order.techGroup, totalPrice: order.totalPrice,
      status: draft.status, statusEnteredAt: draft.statusEnteredAt,
    };
  });
}
