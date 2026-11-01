import { OrderStatus } from "@prisma/client";
import { z } from "zod";
import { stepTimerResetFields } from "@/lib/order-step-timer";
import { resolveInvoicePaths } from "@/lib/order-attachments";
import { prisma } from "@/lib/prisma";
import { canConfirmReimbursement } from "@/lib/permissions";
import { refreshProcurementFeishuCards } from "@/lib/feishu-procurement-card-sync";
import { createDomainAuditEventTx } from "@/lib/project-management/audit";
import { enqueueOrderNotificationTx, orderNotificationEventKey } from "@/lib/notification-producers/procurement";
import { mapOrderItems } from "@/lib/procurement-notification-contract";
import { drainNotificationOutboxSoon } from "@/lib/notification-delivery";
import { logger } from "@/lib/logger";
import {
  lockActiveProcurementUserTx,
} from "@/lib/active-account";

class ReceiptConfirmationError extends Error {}

export async function confirmProcurementByOpenId(
  openId: string,
  orderId: string,
  receiptConfirmed: boolean = false,
  expectedTotalPrice?: number,
  source: "WEB" | "FEISHU" = "WEB",
): Promise<{ message: string }> {
  if (!z.string().uuid().safeParse(orderId).success) throw new Error("订单参数无效");
  if (receiptConfirmed !== true) throw new Error("请确认已收到全部报销款");
  if (typeof expectedTotalPrice !== "number" || !Number.isFinite(expectedTotalPrice) || expectedTotalPrice < 0) {
    throw new Error("请刷新订单后核对收款金额");
  }
  const changed = await prisma.$transaction(async (tx) => {
    await lockActiveProcurementUserTx(tx, openId).catch((error: unknown) => {
      if (error instanceof Error && error.message === "人员已停用，无法执行采购操作") {
        throw new ReceiptConfirmationError(error.message);
      }
      throw error;
    });
    // Read the state and documents only after serializing against other order writes.
    await tx.$queryRaw`SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${orderId} FOR UPDATE`;
    const order = await tx.purchaseOrder.findUnique({
      where: { id: orderId }, include: { initiator: true, items: true },
    });
    if (!order) throw new ReceiptConfirmationError("订单不存在");
    if (order.initiator.openId !== openId) throw new ReceiptConfirmationError("只有采购人可以确认收款");
    if (order.totalPrice !== expectedTotalPrice) throw new ReceiptConfirmationError("报销金额已更新，请刷新后重新核对收款金额");
    if (order.status === "COMPLETED" && order.receiptConfirmedAt) return false;
    if (!canConfirmReimbursement(order.status, openId, order.initiator.openId)) {
      throw new ReceiptConfirmationError("当前状态不能确认收款");
    }
    if (!resolveInvoicePaths(order.invoicePaths, order.invoicePath).length || !order.listDocPath || !order.screenshotPath) {
      throw new ReceiptConfirmationError("凭证不完整，无法确认收款");
    }
    const receiptConfirmedAt = new Date();
    const updated = await tx.purchaseOrder.update({
      where: { id: orderId },
      data: { status: OrderStatus.COMPLETED, receiptConfirmedAt, ...stepTimerResetFields() },
    });
    await createDomainAuditEventTx(tx, {
      actorAccountId: order.initiator.accountId,
      action: "procurement.receipt.confirmed", entityType: "PurchaseOrder", entityId: orderId,
      before: { status: order.status, receiptConfirmedAt: null },
      after: { status: updated.status, receiptConfirmedAt: receiptConfirmedAt.toISOString(), amount: order.totalPrice },
      reason: "采购人确认已收到全部报销款",
      source,
    });
    await enqueueOrderNotificationTx(tx, orderNotificationEventKey(updated), {
      id: updated.id, orderNo: updated.orderNo, initiatorName: updated.initiatorName,
      totalPrice: updated.totalPrice, status: updated.status, statusEnteredAt: updated.statusEnteredAt,
      team: updated.team, techGroup: updated.techGroup, items: mapOrderItems(order.items),
      operatorName: order.initiator.name, actionSummary: "采购人已确认收到全部报销款，报销流程完成",
    });
    return true;
  }).catch((error: unknown) => {
    if (error instanceof ReceiptConfirmationError) throw error;
    logger.error("procurement.receipt.confirm.failed", { module: "procurement", orderId, error });
    throw new Error("确认收款失败，请稍后重试");
  });
  if (changed) {
    drainNotificationOutboxSoon();
    await refreshProcurementFeishuCards(orderId, "采购人已确认收款，报销流程完成");
  }
  return { message: "已确认收款，报销流程完成" };
}
