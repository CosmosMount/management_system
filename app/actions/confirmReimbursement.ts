"use server";

import { revalidateProcurement } from "@/lib/revalidate";
import { auth } from "@/lib/auth";
import { withActionLogging } from "@/lib/logger";
import { confirmProcurementByOpenId } from "@/lib/procurement-confirm-by-open-id";

export async function confirmReimbursement(orderId: string, receiptConfirmed: boolean, expectedTotalPrice: number) {
  const session = await auth();
  if (!session?.user?.openId) {
    throw new Error("未登录");
  }
  return withActionLogging(
    {
      event: "procurement.receipt.confirm",
      module: "procurement",
      action: "confirmReimbursement",
      actorOpenId: session.user.openId,
      actorName: session.user.name ?? "",
      entityType: "PurchaseOrder",
      entityId: orderId,
    },
    async () => confirmReimbursementLogged(orderId, session.user.openId, receiptConfirmed, expectedTotalPrice),
  );
}

async function confirmReimbursementLogged(orderId: string, userOpenId: string, receiptConfirmed: boolean, expectedTotalPrice: number) {
  await confirmProcurementByOpenId(userOpenId, orderId, receiptConfirmed, expectedTotalPrice);

  revalidateProcurement(orderId);
}
