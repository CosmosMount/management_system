"use server";

import { reimbursementAccountSelect } from "@/lib/procurement-reimburser";

import { z } from "zod";
import { auth } from "@/lib/auth";
import { canNotifyProcurementApprover, getUserRoles } from "@/lib/permissions";
import { sendManualProcurementApproverReminder } from "@/lib/procurement-reminders";
import { prisma } from "@/lib/prisma";
import { getNotificationContext } from "@/lib/request-origin";
import { revalidateProcurement } from "@/lib/revalidate";
import {
  lockActiveProcurementUserTx,
  requireActiveProcurementUser,
} from "@/lib/active-account";

const notifySchema = z.object({
  orderId: z.string().min(1),
  message: z
    .string()
    .trim()
    .max(500, "补充说明不能超过 500 个字符")
    .optional(),
});

export type NotifyProcurementApproverResult = {
  ok: boolean;
  message: string;
};

export async function notifyProcurementApprover(
  input: unknown,
): Promise<NotifyProcurementApproverResult> {
  const session = await auth();
  if (!session?.user?.openId) {
    return { ok: false, message: "未登录" };
  }
  try {
    await requireActiveProcurementUser(session.user.openId);
  } catch {
    return { ok: false, message: "人员已停用，无法执行采购操作" };
  }

  const parsed = notifySchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: "请求参数无效" };
  }
  const message = parsed.data.message?.trim() || undefined;

  const order = await prisma.purchaseOrder.findUnique({
    where: { id: parsed.data.orderId },
    include: { reimbursementAccount: { select: reimbursementAccountSelect }, initiator: { select: { openId: true } } },
  });
  if (!order) {
    return { ok: false, message: "订单不存在" };
  }

  const userRoles = await getUserRoles(session.user.openId);

  if (
    !canNotifyProcurementApprover(
      order.status,
      session.user.openId,
      order.initiator.openId,
      userRoles,
      { team: order.team, techGroup: order.techGroup, reimbursementOpenId: order.reimbursementAccount?.person?.status === "ACTIVE" ? order.reimbursementAccount.reimbursementUser?.openId : null },
    )
  ) {
    return { ok: false, message: "当前状态不可催促处理人" };
  }

  const result = await prisma.$transaction(
    async (tx) => {
      await lockActiveProcurementUserTx(tx, session.user.openId);
      await tx.$queryRaw`SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${order.id} FOR UPDATE`;
      const current = await tx.purchaseOrder.findUnique({ where: { id: order.id } });
      if (!current || current.status !== order.status || current.reimbursementAccountId !== order.reimbursementAccountId) {
        return { ok: false, message: "订单已更新，请刷新后重试" };
      }
      return sendManualProcurementApproverReminder({
        orderId: order.id,
        actorName: session.user.name ?? order.initiatorName,
        message,
        context: await getNotificationContext(),
      });
    },
    { maxWait: 5_000, timeout: 60_000 },
  );

  if (result.ok) {
    revalidateProcurement(order.id);
  }

  return result;
}
