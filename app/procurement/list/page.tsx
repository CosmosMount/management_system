import { auth } from "@/lib/auth";
import { LiveAutoRefresh } from "@/components/live-auto-refresh";
import { OrdersTable } from "@/components/orders-table";
import { ProcurementListHeader } from "@/components/procurement/procurement-back-link";
import { ProcurementPageLayout } from "@/components/procurement/procurement-page-layout";
import { prisma } from "@/lib/prisma";
import { getUserRoles } from "@/lib/permissions";
import { getCurrentUserLiveVersion } from "@/lib/live-version-current";
import { procurementListWhere } from "@/lib/procurement-visibility";
import { userHasSignature } from "@/lib/user-signature";
import { isActiveFeishuOpenId } from "@/lib/active-account";
import { OrderStatus } from "@prisma/client";
import { statusLabels } from "@/lib/permissions-client";
import { Button } from "@/components/ui/button";

type Props = { searchParams: Promise<{ status?: string }> };

export default async function OrdersPage({ searchParams }: Props) {
  const requestedStatus = (await searchParams).status;
  const status = Object.values(OrderStatus).find((value) => value === requestedStatus);
  const liveVersion = await getCurrentUserLiveVersion("procurement");
  const session = await auth();
  const viewerOpenId = session?.user?.openId;
  const actionOpenId =
    viewerOpenId && (await isActiveFeishuOpenId(viewerOpenId))
      ? viewerOpenId
      : undefined;
  const userRoles = actionOpenId
    ? await getUserRoles(actionOpenId)
    : [];
  const hasSignature = actionOpenId
    ? await userHasSignature(actionOpenId)
    : false;
  const viewerAccountId = actionOpenId
    ? (await prisma.user.findUnique({ where: { openId: actionOpenId }, select: { accountId: true } }))?.accountId
    : null;

  const orders = await prisma.purchaseOrder.findMany({
    where: {
      AND: [
        procurementListWhere(viewerOpenId, { includeRejected: true }),
        ...(status ? [{ status }] : []),
      ],
    },
    include: {
      items: true,
      purchaseApprovals: { select: { approverId: true, round: true, approvedAt: true } },
      initiator: { select: { openId: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  const rows = orders.map((order) => ({
    id: order.id,
    orderNo: order.orderNo,
    initiatorName: order.initiatorName,
    initiatorOpenId: order.initiator.openId,
    team: order.team,
    techGroup: order.techGroup,
    totalPrice: order.totalPrice,
    status: order.status,
    teamApproved: order.teamApproved,
    techGroupApproved: order.techGroupApproved,
    canApproveManagement: order.status === "MANAGEMENT_REVIEW" &&
      userRoles.some((role) => role.role === "TECH_GROUP_ADMIN") &&
      order.purchaseApprovals.some((approval) =>
        approval.round === order.purchaseApprovalRound &&
        approval.approverId === viewerAccountId && !approval.approvedAt),
    invoicePaths: order.invoicePaths,
    invoicePath: order.invoicePath,
    listDocPath: order.listDocPath,
    screenshotPath: order.screenshotPath,
    createdAt: order.createdAt.toISOString(),
    items: order.items,
  }));

  return (
    <>
      <LiveAutoRefresh
        scope="procurement"
        initialVersion={liveVersion}
        intervalMs={6000}
      />
      <ProcurementListHeader />
      <ProcurementPageLayout>
        <section className="min-w-0 md:rounded-xl md:border md:bg-card">
          <form method="get" className="mb-3 flex flex-wrap items-center gap-2 md:mb-0 md:border-b md:border-border-subtle md:px-4 md:py-3">
            <label htmlFor="order-status-filter" className="text-sm text-muted-foreground">订单状态</label>
            <select id="order-status-filter" name="status" defaultValue={status ?? ""} className="h-9 min-w-48 rounded-lg border border-input bg-card px-3 text-sm">
              <option value="">全部状态</option>
              {Object.values(OrderStatus).map((value) => <option key={value} value={value}>{statusLabels[value]}</option>)}
            </select>
            <Button type="submit" variant="outline">筛选</Button>
            <span className="ml-auto text-13 text-muted-foreground">共 {rows.length} 条</span>
          </form>
          <div className="md:px-2 md:pb-2">
            <OrdersTable
              orders={rows}
              userRoles={userRoles}
              userOpenId={actionOpenId}
              hasSignature={hasSignature}
            />
          </div>
        </section>
      </ProcurementPageLayout>
    </>
  );
}
