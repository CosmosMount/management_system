"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { OrderStatus } from "@prisma/client";
import { mapOrderItems } from "@/lib/procurement-notification-contract";
import {
  enqueueOrderNotificationTx,
  orderNotificationEventKey,
} from "@/lib/notification-producers/procurement";
import { drainNotificationOutboxSoon } from "@/lib/notification-delivery";
import { refreshProcurementFeishuCards } from "@/lib/feishu-procurement-card-sync";
import { procurementTeacherApprovalResult } from "@/lib/feishu-procurement-card";
import { stepTimerResetFields } from "@/lib/order-step-timer";
import { prisma } from "@/lib/prisma";
import { getNotificationContext } from "@/lib/request-origin";
import { routes } from "@/lib/routes";
import {
  canApproveOrder,
  getStatusTransition,
  getUserRoles,
} from "@/lib/permissions";
import {
  lockActiveProcurementUserTx,
  requireActiveProcurementUser,
} from "@/lib/active-account";

export async function updateOrderStatus(orderId: string, statusEnteredAt: string) {
  const session = await auth();
  if (!session?.user?.openId) {
    throw new Error("未登录");
  }
  await requireActiveProcurementUser(session.user.openId);

  const userRoles = await getUserRoles(session.user.openId);
  if (userRoles.length === 0) {
    throw new Error("无操作权限");
  }

  const order = await prisma.purchaseOrder.findUnique({
    where: { id: orderId },
    include: { items: true },
  });
  if (!order) {
    throw new Error("订单不存在");
  }
  if (statusEnteredAt !== order.statusEnteredAt.toISOString()) throw new Error("订单状态已更新，请刷新后重试");

  const scope = { team: order.team, techGroup: order.techGroup };

  if (
    !canApproveOrder(order.status, userRoles, scope)
  ) {
    throw new Error("当前状态不允许此操作");
  }

  const transition = getStatusTransition(order.status);
  if (!transition) {
    throw new Error("当前状态不允许此操作");
  }

  const context = await getNotificationContext();
  const notifyStatuses: OrderStatus[] = [
    OrderStatus.PURCHASE_APPROVED,
  ];
  const { updated, shouldDrain } = await prisma.$transaction(async (tx) => {
    await lockActiveProcurementUserTx(tx, session.user.openId);
    const locked = await tx.purchaseOrder.updateMany({
      where: { id: orderId, status: order.status, statusEnteredAt: order.statusEnteredAt },
      data: {
        status: transition.next,
        ...(transition.next === OrderStatus.PURCHASE_APPROVED
          ? { purchaseApprovedAt: new Date() }
          : {}),
        ...stepTimerResetFields(),
      },
    });
    if (locked.count !== 1) {
      throw new Error("订单状态已更新，请刷新后重试");
    }

    const record = await tx.purchaseOrder.findUniqueOrThrow({
      where: { id: orderId },
    });
    if (notifyStatuses.includes(record.status)) {
      await enqueueOrderNotificationTx(
        tx,
        orderNotificationEventKey(record),
        {
          id: record.id,
          orderNo: record.orderNo,
          initiatorName: record.initiatorName,
          totalPrice: record.totalPrice,
          status: record.status,
          statusEnteredAt: record.statusEnteredAt,
          team: record.team,
          techGroup: record.techGroup,
          items: mapOrderItems(order.items),
          operatorName: session.user.name ?? "指导老师",
          actionSummary: "指导老师通过采购申请，申请人现在可以发起报销",
        },
        context,
      );
      return { updated: record, shouldDrain: true };
    }
    return { updated: record, shouldDrain: false };
  });

  if (shouldDrain) {
    if (order.status === OrderStatus.TEACHER_REVIEW) {
      await refreshProcurementFeishuCards(
        orderId,
        procurementTeacherApprovalResult(updated.orderNo),
      );
    }
    drainNotificationOutboxSoon();
  }

  revalidatePath(routes.procurement.list);
  revalidatePath(`${routes.procurement.detail(orderId)}`);
  return updated;
}
