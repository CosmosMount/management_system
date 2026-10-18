import { OrderStatus } from "@prisma/client";
import { clearProcurementRejectionFields } from "@/lib/procurement-rejection";
import { stepTimerResetFields } from "@/lib/order-step-timer";
import { revalidateProcurement } from "@/lib/revalidate";
import { canEditProcurementOrder } from "@/lib/permissions-client";
import { prisma } from "@/lib/prisma";
import {
  lockActiveProcurementUserTx,
  requireActiveProcurementUser,
} from "@/lib/active-account";

export function procurementWithdrawToDraftFields() {
  return {
    status: OrderStatus.DRAFT,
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

/** 老师审核通过前，将审批中订单撤回为草稿以便采购人编辑 */
export async function ensureProcurementOrderEditableDraft(
  orderId: string,
  userOpenId: string,
) {
  await requireActiveProcurementUser(userOpenId);
  const order = await prisma.purchaseOrder.findUnique({
    where: { id: orderId },
    include: {
      items: true,
      initiator: { select: { openId: true } },
    },
  });
  if (!order) {
    throw new Error("订单不存在");
  }
  if (
    !canEditProcurementOrder(
      order.status,
      userOpenId,
      order.initiator.openId,
    )
  ) {
    throw new Error("无权限编辑该订单");
  }
  if (order.status === OrderStatus.DRAFT) {
    return order;
  }

  if (
    order.status !== OrderStatus.MANAGEMENT_REVIEW &&
    order.status !== OrderStatus.TEACHER_REVIEW
  ) {
    throw new Error("当前状态不可编辑");
  }

  const updated = await prisma.$transaction(async (tx) => {
    await lockActiveProcurementUserTx(tx, userOpenId);
    return tx.purchaseOrder.updateMany({
      where: { id: orderId, status: order.status },
      data: procurementWithdrawToDraftFields(),
    });
  });
  if (updated.count !== 1) {
    throw new Error("订单状态已更新，请刷新后重试");
  }

  revalidateProcurement(orderId);

  return prisma.purchaseOrder.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      items: true,
      initiator: { select: { openId: true } },
    },
  });
}
