import { OrderStatus } from "@prisma/client";
import { mapOrderItems } from "@/lib/procurement-notification-contract";
import { enqueueOrderNotificationTx, orderNotificationEventKey } from "@/lib/notification-producers/procurement";
import { drainNotificationOutboxSoon } from "@/lib/notification-delivery";
import { refreshProcurementFeishuCards } from "@/lib/feishu-procurement-card-sync";
import { procurementTeacherApprovalResult } from "@/lib/feishu-procurement-card";
import { getDefaultNotificationContext } from "@/lib/request-origin";
import { stepTimerResetFields } from "@/lib/order-step-timer";
import { prisma } from "@/lib/prisma";
import { canApproveOrder, getUserRoles } from "@/lib/permissions";
import { approvePurchaseByOpenId } from "@/lib/purchase-approval";
import { requireApproverSignature } from "@/lib/user-signature";
import { lockActiveProcurementUserTx, requireActiveProcurementUser } from "@/lib/active-account";

type ApproveOptions = { teacherOnly?: boolean; expectedStatusEnteredAt?: Date };

export async function approveProcurementByOpenId(
  openId: string,
  orderId: string,
  options: ApproveOptions = {},
): Promise<{ message: string }> {
  await requireActiveProcurementUser(openId);
  const order = await prisma.purchaseOrder.findUnique({
    where: { id: orderId }, include: { items: true },
  });
  if (!order) throw new Error("订单不存在");
  if (options.expectedStatusEnteredAt && order.statusEnteredAt.getTime() !== options.expectedStatusEnteredAt.getTime()) {
    throw new Error("该审批卡片已失效，请打开系统查看最新状态");
  }

  if (order.status === OrderStatus.MANAGEMENT_REVIEW) {
    if (options.teacherOnly) throw new Error("当前为采购联合审核，不能使用老师审核操作");
    return approvePurchaseByOpenId(openId, orderId, order.statusEnteredAt.toISOString());
  }
  if (order.status !== OrderStatus.TEACHER_REVIEW) {
    throw new Error("当前订单状态不支持在飞书中审批");
  }
  const userRoles = await getUserRoles(openId);
  if (!canApproveOrder(order.status, userRoles, order)) {
    throw new Error("无老师审核权限");
  }
  await requireApproverSignature(openId);
  const teacher = await prisma.user.findUnique({ where: { openId }, select: { name: true } });
  const updated = await prisma.$transaction(async (tx) => {
    await lockActiveProcurementUserTx(tx, openId);
    const locked = await tx.purchaseOrder.updateMany({
      where: { id: orderId, status: OrderStatus.TEACHER_REVIEW, statusEnteredAt: order.statusEnteredAt },
      data: {
        status: OrderStatus.PURCHASE_APPROVED,
        purchaseApprovedAt: new Date(),
        ...stepTimerResetFields(),
      },
    });
    if (locked.count !== 1) throw new Error("订单状态已更新，请刷新后重试");
    const record = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId } });
    await enqueueOrderNotificationTx(tx, orderNotificationEventKey(record), {
      id: record.id,
      orderNo: record.orderNo,
      initiatorName: record.initiatorName,
      totalPrice: record.totalPrice,
      status: record.status,
      statusEnteredAt: record.statusEnteredAt,
      team: record.team,
      techGroup: record.techGroup,
      items: mapOrderItems(order.items),
      operatorName: teacher?.name ?? "指导老师",
      actionSummary: "指导老师通过采购申请，申请人现在可以发起报销",
    }, getDefaultNotificationContext());
    return record;
  });
  const resultMessage = procurementTeacherApprovalResult(updated.orderNo);
  await refreshProcurementFeishuCards(orderId, resultMessage);
  drainNotificationOutboxSoon();
  return { message: resultMessage };
}
