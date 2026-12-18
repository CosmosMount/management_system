"use server";

import { auth } from "@/lib/auth";
import { withActionLogging } from "@/lib/logger";
import { approvePurchaseByOpenId } from "@/lib/purchase-approval";
import { revalidateProcurement } from "@/lib/revalidate";

export async function approveManagementReview(orderId: string, statusEnteredAt: string) {
  const session = await auth();
  if (!session?.user?.openId) throw new Error("未登录");
  const result = await withActionLogging(
    {
      event: "procurement.purchase_approval.approve",
      module: "procurement",
      action: "approveManagementReview",
      actorOpenId: session.user.openId,
      actorName: session.user.name ?? "",
      entityType: "PurchaseOrder",
      entityId: orderId,
    },
    () => approvePurchaseByOpenId(session.user.openId, orderId, statusEnteredAt),
  );
  revalidateProcurement(orderId);
  return result;
}
