import { reimbursementAccountSelect } from "@/lib/procurement-reimburser";
import { auth } from "@/lib/auth";
import { LiveAutoRefresh } from "@/components/live-auto-refresh";
import { OrdersTable } from "@/components/orders-table";
import { ProcurementListHeader } from "@/components/procurement/procurement-back-link";
import { ProcurementPageLayout } from "@/components/procurement/procurement-page-layout";
import { prisma } from "@/lib/prisma";
import { getRequestUserRoles as getUserRoles } from "@/lib/permissions";
import { getCurrentUserLiveVersion } from "@/lib/live-version-current";
import { procurementListWhere } from "@/lib/procurement-visibility";
import { userHasSignature } from "@/lib/user-signature";
import { isActiveFeishuOpenId } from "@/lib/active-account";
import { OrderStatus, type Prisma } from "@prisma/client";
import { canWithdrawProcurementOrder, statusLabels } from "@/lib/permissions-client";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";

type Props = { searchParams: Promise<{ status?: string; page?: string }> };

export default async function OrdersPage({ searchParams }: Props) {
  const params = await searchParams;
  const requestedStatus = params.status;
  const requestedPage = Number(params.page ?? 1);
  const pageSize = 20;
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

  const where: Prisma.PurchaseOrderWhereInput = {
    AND: [procurementListWhere(viewerOpenId, { includeRejected: true }), ...(status ? [{ status }] : [])],
  };
  const count = await prisma.purchaseOrder.count({ where });
  const pageCount = Math.max(1, Math.ceil(count / pageSize));
  const page = Math.min(Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1, pageCount);
  function pageHref(nextPage: number) {
    const query = new URLSearchParams();
    if (status) query.set("status", status);
    query.set("page", String(nextPage));
    return `/procurement/list?${query}`;
  }
  const orders = await prisma.purchaseOrder.findMany({
    where,
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: {
      updatedAt: true, reimbursementAccountId: true, id: true, orderNo: true, initiatorName: true, team: true, techGroup: true,
      totalPrice: true, status: true, statusEnteredAt: true, teamApproved: true, techGroupApproved: true,
      purchaseApprovalRound: true, invoicePaths: true, invoicePath: true, isWorkshopFee: true, rejectedAt: true,
      listDocPath: true, screenshotPath: true, createdAt: true,
      items: { select: {
        id: true, name: true, spec: true, itemKind: true, purchaseLink: true,
        referenceImagePath: true, referenceImagePaths: true, quantity: true, unitPrice: true,
      } },
      purchaseApprovals: { select: { approverId: true, round: true, approvedAt: true, kind: true } },
      reimbursementAccount: { select: reimbursementAccountSelect }, initiator: { select: { openId: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });

  const rows = orders.map((order) => ({
    id: order.id,
    orderNo: order.orderNo,
    initiatorName: order.initiatorName,
    initiatorOpenId: order.initiator.openId,
    reimbursementOpenId: order.reimbursementAccount?.person?.status === "ACTIVE" ? order.reimbursementAccount.reimbursementUser?.openId : null,
    reimbursementAccountId: order.reimbursementAccountId,
    updatedAt: order.updatedAt.toISOString(),
    canWithdraw: canWithdrawProcurementOrder(order, actionOpenId),
    team: order.team,
    techGroup: order.techGroup,
    totalPrice: order.totalPrice,
    status: order.status,
    statusEnteredAt: order.statusEnteredAt.toISOString(),
    teamApproved: order.teamApproved,
    techGroupApproved: order.techGroupApproved,
    purchaseApprovalKind: order.status === "MANAGEMENT_REVIEW"
      ? order.purchaseApprovals.find((approval) =>
        approval.round === order.purchaseApprovalRound &&
        approval.approverId === viewerAccountId && !approval.approvedAt)?.kind ?? null
      : null,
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
            <span className="ml-auto text-13 text-muted-foreground">共 {count} 条</span>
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
        <nav aria-label="采购订单分页" className="mt-4 flex flex-wrap items-center justify-end gap-3">
          <span className="text-sm text-muted-foreground">第 {page} / {pageCount} 页</span>
          {page > 1 && <Link prefetch={false} href={pageHref(page - 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>上一页订单</Link>}
          {page < pageCount && <Link prefetch={false} href={pageHref(page + 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>下一页订单</Link>}
        </nav>
      </ProcurementPageLayout>
    </>
  );
}
