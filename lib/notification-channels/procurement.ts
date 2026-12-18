import type { NotificationOutbox } from "@prisma/client";
import { defaultAppOrigin } from "@/lib/app-origin";
import type { FeishuBotKind } from "@/lib/feishu-app-config";
import {
  isProcurementApprovalNotification,
  resolveProcurementBotKind,
} from "@/lib/feishu-bot-routing";
import {
  PROCUREMENT_ORDER_WEBHOOK_RECIPIENT_OPEN_ID,
  sendApplicantResubmitNotification,
  sendApplicantResubmitNotificationToOpenId,
  sendOrderNotification,
  sendOrderNotificationToOpenId,
  sendProcurementRejectedNotification,
  sendProcurementRejectedNotificationToOpenId,
  sendProcurementReturnDraftNotification,
  sendProcurementReturnDraftNotificationToOpenId,
} from "@/lib/feishu-procurement-order-notifications";
import {
  sendBudgetThresholdNotification,
  sendBudgetThresholdNotificationToOpenId,
} from "@/lib/feishu-procurement-budget-notifications";
import {
  collectOrderInitiatorOpenIds,
  collectOrderNotificationRecipientOpenIds,
} from "@/lib/procurement-notification-recipients";
import {
  orderOutboxPayloadSchema,
  type OrderOutboxPayload,
} from "@/lib/notification-contracts/procurement";
import type {
  NotificationChannelAdapter,
  NotificationDeliveryTarget,
} from "@/lib/notification-channel-adapter";
import { NonRetryableNotificationError } from "@/lib/notification-channel-adapter";
import { CanceledNotificationError } from "@/lib/notification-channel-adapter";
import type { FeishuSendResult } from "@/lib/feishu-message";
import { filterActiveFeishuOpenIds } from "@/lib/active-account";
import { parseNotificationPayload } from "@/lib/notification-payload";
import { prisma } from "@/lib/prisma";
import { collectReminderRecipientOpenIds } from "@/lib/procurement-reminder-recipients";
import { buildStaleReminderCard, sendReminderCardToOpenIdResult, toReminderOrderCardPayload } from "@/lib/procurement-reminder-card";
import { enrichOrderCardPayloadFromDb } from "@/lib/feishu-order-card-payload";

function parseRow(row: NotificationOutbox): {
  data: OrderOutboxPayload;
  botKind: FeishuBotKind;
} {
  const data: OrderOutboxPayload = parseNotificationPayload(
    row,
    orderOutboxPayloadSchema,
    {
      invalidJson: "采购通知 payload 不是有效 JSON",
      invalidPayload: "采购通知 payload 不符合持久化契约",
      metadata: (kind) =>
        `采购通知元数据不一致：type=${row.type}，payload.kind=${kind}`,
    },
  );
  if (row.botKind !== "notification" && row.botKind !== "approval") {
    throw new NonRetryableNotificationError(
      `采购通知机器人类型无效：${row.botKind}`,
    );
  }
  const actual = row.botKind;
  const expected =
    data.kind === "order"
      ? resolveProcurementBotKind(data.order.status)
      : data.kind === "scheduled_reminder"
        ? resolveProcurementBotKind(data.expectedStatus)
        : "notification";
  if (actual !== expected) {
    throw new NonRetryableNotificationError(
      `采购通知机器人类型无效：${data.kind} 应使用 ${expected}`,
    );
  }
  if (data.kind === "order" && data.expectedStatusEnteredAt) {
    data.order.approvalStageEnteredAt = data.expectedStatusEnteredAt;
  }
  return { data, botKind: actual };
}

function deliveryTarget(result: FeishuSendResult): NotificationDeliveryTarget {
  if (result.status === "skipped") {
    throw new Error(`FEISHU_DELIVERY_SKIPPED: ${result.reason}`);
  }
  return {
    receiveId: result.receiveId,
    receiveIdType: result.receiveIdType,
  };
}

async function currentScheduledReminderOrder(
  data: Extract<OrderOutboxPayload, { kind: "scheduled_reminder" }>,
) {
  const order = await prisma.purchaseOrder.findUnique({
    where: { id: data.orderId },
    include: { items: true },
  });
  if (
    !order ||
    order.status !== data.expectedStatus ||
    order.statusEnteredAt.toISOString() !== data.expectedStatusEnteredAt
  ) {
    return null;
  }
  return order;
}

async function isCurrentOrderNotification(data: Extract<OrderOutboxPayload, { kind: "order" }>) {
  const current = await prisma.purchaseOrder.findUnique({
    where: { id: data.order.id }, select: { status: true, statusEnteredAt: true, reimbursementAccountId: true },
  });
  return !!current && current.status === data.order.status &&
    (data.expectedReimbursementAccountId === undefined || current.reimbursementAccountId === data.expectedReimbursementAccountId) &&
    (!data.expectedStatusEnteredAt || current.statusEnteredAt.toISOString() === data.expectedStatusEnteredAt);
}

async function sendToRecipient(
  row: NotificationOutbox,
  recipientOpenId: string,
): Promise<NotificationDeliveryTarget> {
  if (
    recipientOpenId !== PROCUREMENT_ORDER_WEBHOOK_RECIPIENT_OPEN_ID &&
    (await filterActiveFeishuOpenIds([recipientOpenId])).length === 0
  ) {
    throw new CanceledNotificationError("收件人已停用，取消本次投递");
  }
  const { data, botKind } = parseRow(row);
  const context = { appOrigin: data.appOrigin ?? defaultAppOrigin() };
  if (data.kind === "scheduled_reminder") {
    const order = await currentScheduledReminderOrder(data);
    if (!order) throw new CanceledNotificationError("订单已离开本次催办环节");
    const currentRecipients = await collectReminderRecipientOpenIds(order);
    if (!currentRecipients.includes(recipientOpenId)) {
      throw new CanceledNotificationError("收件人不再负责本次催办环节");
    }
    const payload = await enrichOrderCardPayloadFromDb(toReminderOrderCardPayload(order));
    const stuckDays = Math.max(1, Math.floor((Date.now() - order.statusEnteredAt.getTime()) / (24 * 60 * 60 * 1000)));
    const card = await buildStaleReminderCard(payload, stuckDays, context);
    const result = await sendReminderCardToOpenIdResult(recipientOpenId, card, botKind, order.id, order.status);
    return deliveryTarget(result);
  }
  if (data.kind === "order") {
    if (!(await isCurrentOrderNotification(data))) {
      throw new CanceledNotificationError("订单已离开本次通知环节");
    }
    if (data.order.status === "PENDING_FINANCE_REVIEW" &&
        recipientOpenId !== PROCUREMENT_ORDER_WEBHOOK_RECIPIENT_OPEN_ID &&
        !(await collectOrderNotificationRecipientOpenIds(data.order)).includes(recipientOpenId)) {
      throw new CanceledNotificationError("收件人不再是采购人指定的报销员");
    }
    const result = await sendOrderNotificationToOpenId(
      data.order,
      recipientOpenId,
      context,
      botKind,
    );
    return result ? deliveryTarget(result) : null;
  }
  if (data.kind === "budget_threshold") {
    const result = await sendBudgetThresholdNotificationToOpenId(
      data.budget,
      recipientOpenId,
      context,
      botKind,
    );
    return deliveryTarget(result);
  }
  if (data.kind === "procurement_rejected") {
    const result = await sendProcurementRejectedNotificationToOpenId(
      data.order,
      recipientOpenId,
      data.reason,
      data.rejectedByName,
      context,
      botKind,
    );
    return result ? deliveryTarget(result) : null;
  }
  if (data.kind === "procurement_return_draft") {
    const result = await sendProcurementReturnDraftNotificationToOpenId(
      data.order,
      recipientOpenId,
      data.reason,
      data.returnedByName,
      context,
      botKind,
    );
    return result ? deliveryTarget(result) : null;
  }
  const result = await sendApplicantResubmitNotificationToOpenId(
    data.order,
    recipientOpenId,
    data.reason,
    data.financeName,
    context,
    botKind,
  );
  return result ? deliveryTarget(result) : null;
}

export const procurementNotificationChannel: NotificationChannelAdapter = {
  channel: "procurement",
  async resolveRecipientPlan(row) {
    const { data } = parseRow(row);
    if (data.kind === "scheduled_reminder") {
      const order = await currentScheduledReminderOrder(data);
      if (!order) {
        return { supported: true, openIds: [], cancelReason: "订单已离开本次催办环节" };
      }
      const openIds = await collectReminderRecipientOpenIds(order);
      return {
        supported: true,
        openIds,
        directOpenIds: openIds,
        requiresDirectRecipient: true,
        emptyRecipientReason: "当前环节没有可催办的处理人",
      };
    }
    if (data.kind === "order") {
      if (!(await isCurrentOrderNotification(data))) {
        return { supported: true, openIds: [], cancelReason: "订单已离开本次通知环节" };
      }
      const directOpenIds = await collectOrderNotificationRecipientOpenIds(
        data.order,
      );
      const openIds = [...directOpenIds];
      if (
        data.order.status !== "PURCHASE_APPROVED" &&
        data.order.status !== "REIMBURSEMENT_CLOSED" &&
        data.order.status !== "PENDING_APPLICANT_DOCS" &&
        data.order.status !== "PENDING_APPLICANT_CONFIRM"
      ) {
        openIds.unshift(PROCUREMENT_ORDER_WEBHOOK_RECIPIENT_OPEN_ID);
      }
      return {
        supported: true,
        openIds: [...new Set(openIds)],
        directOpenIds: [...new Set(directOpenIds)],
        requiresDirectRecipient: isProcurementApprovalNotification(
          data.order.status,
        ),
      };
    }
    if (data.kind === "budget_threshold") {
      const openIds = await filterActiveFeishuOpenIds(
        data.budget.recipientOpenIds,
      );
      return {
        supported: true,
        openIds,
      };
    }
    return {
      supported: true,
      openIds: [
        PROCUREMENT_ORDER_WEBHOOK_RECIPIENT_OPEN_ID,
        ...(await collectOrderInitiatorOpenIds(data.order)),
      ],
    };
  },
  sendToRecipient,
  async sendComposite(row) {
    const { data, botKind } = parseRow(row);
    const context = { appOrigin: data.appOrigin ?? defaultAppOrigin() };
    if (data.kind === "scheduled_reminder") {
      throw new NonRetryableNotificationError("定时催办仅支持逐收件人投递");
    }
    if (data.kind === "order") {
      if (!(await isCurrentOrderNotification(data))) throw new CanceledNotificationError("订单已离开本次通知环节");
      await sendOrderNotification(data.order, context, botKind);
      return;
    }
    if (data.kind === "procurement_rejected") {
      await sendProcurementRejectedNotification(
        data.order,
        data.reason,
        data.rejectedByName,
        context,
        botKind,
      );
      return;
    }
    if (data.kind === "budget_threshold") {
      await sendBudgetThresholdNotification(data.budget, context, botKind);
      return;
    }
    if (data.kind === "procurement_return_draft") {
      await sendProcurementReturnDraftNotification(
        data.order,
        data.reason,
        data.returnedByName,
        context,
        botKind,
      );
      return;
    }
    await sendApplicantResubmitNotification(
      data.order,
      data.reason,
      data.financeName,
      context,
      botKind,
    );
  },
};
