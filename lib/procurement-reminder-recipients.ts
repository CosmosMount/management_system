import { collectReimburserOpenIds } from "@/lib/procurement-reimburser";
import type { OrderStatus } from "@prisma/client";
import { getOpenIdsByRole } from "@/lib/permissions";
import { statusApproverRole } from "@/lib/permissions-client";
import { collectOrderInitiatorOpenIds } from "@/lib/procurement-notification-recipients";
import { collectPendingPurchaseApproverOpenIds } from "@/lib/purchase-approval";

export type ReminderOrderScope = {
  id: string;
  status: OrderStatus;
  team: string;
  techGroup: string;
  teamApproved: boolean;
  techGroupApproved: boolean;
};

export async function collectReminderRecipientOpenIds(
  order: ReminderOrderScope,
): Promise<string[]> {
  if (
    order.status === "PENDING_APPLICANT_DOCS" ||
    order.status === "PENDING_APPLICANT_CONFIRM" ||
    order.status === "PURCHASE_APPROVED"
  ) {
    return collectOrderInitiatorOpenIds(order);
  }
  if (order.status === "PENDING_FINANCE_REVIEW") return collectReimburserOpenIds(order.id);
  if (order.status === "MANAGEMENT_REVIEW") {
    return collectPendingPurchaseApproverOpenIds(order.id);
  }
  const role = statusApproverRole[order.status];
  if (!role) return [];
  return getOpenIdsByRole(role, order);
}
