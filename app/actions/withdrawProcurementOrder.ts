"use server";

import { after } from "next/server";
import { auth } from "@/lib/auth";
import { refreshProcurementFeishuCards } from "@/lib/feishu-procurement-card-sync";
import { logger } from "@/lib/logger";
import { ensureProcurementOrderEditableDraft } from "@/lib/procurement-order-draft";
import { revalidateProcurement } from "@/lib/revalidate";

export async function withdrawProcurementOrderForEdit(orderId: string, expectedUpdatedAt: string) {
  const session = await auth();
  if (!session?.user?.openId) {
    throw new Error("未登录");
  }

  const draft = await ensureProcurementOrderEditableDraft(orderId, session.user.openId, expectedUpdatedAt);
  revalidateProcurement(orderId);
  if (process.env.NOTIFICATION_DELIVERY_DISABLED !== "true") {
    after(async () => {
      try {
        await refreshProcurementFeishuCards(orderId, "采购人已撤回订单，本轮审批已结束", draft);
      } catch (error) {
        logger.error("procurement.order.withdraw.card_refresh.failed", { module: "procurement", orderId, error });
      }
    });
  }
  return { id: orderId };
}
