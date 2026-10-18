import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { LiveAutoRefresh } from "@/components/live-auto-refresh";
import { OrderActions } from "@/components/order-actions";
import { OrderDraftActions } from "@/components/order-draft-actions";
import { PurchaseOrderDeleteByAdminButton } from "@/components/admin-delete-actions";
import { OrderAttachmentsCard } from "@/components/order-attachments";
import { OrderPageFocus } from "@/components/order-page-focus";
import { OrderReimbursementActions } from "@/components/order-reimbursement-actions";
import { ReimbursementLifecycleActions } from "@/components/reimbursement-lifecycle-actions";
import { ProcurementNotifyApproverButton } from "@/components/procurement-notify-approver-button";
import { OrderRejectionNotice } from "@/components/procurement/order-rejection-notice";
import { OrdersBackHeader } from "@/components/procurement/procurement-back-link";
import { ProcurementPageLayout } from "@/components/procurement/procurement-page-layout";
import styles from "@/components/procurement/procurement-responsive.module.css";
import { Badge } from "@/components/ui/badge";
import {
  CheckCircle2,
  CircleDashed,
  Info,
  ListOrdered,
} from "lucide-react";
import { PurchaseItemReferenceCell } from "@/components/purchase-item-reference-cell";
import { formatPurchaseItemKind } from "@/lib/purchase-item-kind";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { prisma } from "@/lib/prisma";
import { getCurrentUserLiveVersion } from "@/lib/live-version-current";
import { groupOrderAttachments } from "@/lib/order-attachments";
import {
  canViewReimbursementAttachments,
  canWithdrawProcurementOrder,
  canNotifyProcurementApprover,
  getUserRoles,
  isSuperAdmin,
  statusLabels,
} from "@/lib/permissions";
import { canViewProcurementOrder } from "@/lib/procurement-visibility";
import { resolveProcurementHandlerNames } from "@/lib/procurement-order-handlers";
import { shouldShowProcurementRejectionNotice } from "@/lib/procurement-rejection";
import { userHasSignature } from "@/lib/user-signature";
import { isActiveFeishuOpenId } from "@/lib/active-account";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ focus?: string; from?: string }>;
};

export default async function OrderDetailPage({ params, searchParams }: Props) {
  const { id } = await params;
  const liveVersion = await getCurrentUserLiveVersion("procurement-order", id);
  const { focus, from } = await searchParams;
  const session = await auth();
  const viewerOpenId = session?.user?.openId;
  const actionOpenId =
    viewerOpenId && (await isActiveFeishuOpenId(viewerOpenId))
      ? viewerOpenId
      : undefined;
  const userRoles = actionOpenId
    ? await getUserRoles(actionOpenId)
    : [];
  const admin = actionOpenId ? await isSuperAdmin(actionOpenId) : false;
  const hasSignature = actionOpenId
    ? await userHasSignature(actionOpenId)
    : false;
  const viewerAccountId = actionOpenId
    ? (await prisma.user.findUnique({ where: { openId: actionOpenId }, select: { accountId: true } }))?.accountId
    : null;

  const order = await prisma.purchaseOrder.findUnique({
    where: { id },
    include: {
      items: true,
      purchaseApprovals: true,
      initiator: { select: { openId: true } },
    },
  });

  if (!order) {
    notFound();
  }

  if (
    !canViewProcurementOrder(
      order.status,
      viewerOpenId,
      order.initiator.openId,
      admin,
    )
  ) {
    notFound();
  }

  const orderScope = { team: order.team, techGroup: order.techGroup };
  const currentApprovals = order.purchaseApprovals.filter(
    (approval) => approval.round === order.purchaseApprovalRound,
  );
  const canApproveManagement = order.status === "MANAGEMENT_REVIEW" &&
    userRoles.some((role) => role.role === "TECH_GROUP_ADMIN") &&
    currentApprovals.some((approval) => approval.approverId === viewerAccountId && !approval.approvedAt);
  const attachments = groupOrderAttachments(order);
  const canViewAttachments = canViewReimbursementAttachments(
    order.status,
    userRoles,
    orderScope,
    viewerOpenId,
    order.initiator.openId,
  );

  const canWithdrawForEdit = canWithdrawProcurementOrder(
    order.status,
    actionOpenId,
    order.initiator.openId,
  );
  const canNotifyApprover = canNotifyProcurementApprover(
    order.status,
    actionOpenId,
    order.initiator.openId,
    userRoles,
    orderScope,
  );
  const currentHandler = canNotifyApprover
    ? (
        await resolveProcurementHandlerNames([
          {
            id: order.id,
            status: order.status,
            team: order.team,
            techGroup: order.techGroup,
            initiatorName: order.initiatorName,
            teamApproved: order.teamApproved,
            techGroupApproved: order.techGroupApproved,
          },
        ])
      ).get(order.id)
    : undefined;

  return (
    <>
      <LiveAutoRefresh
        scope="procurement-order"
        resourceId={order.id}
        initialVersion={liveVersion}
        intervalMs={5000}
      />
      <OrderPageFocus focus={focus ?? null} fromNotify={from === "notify"} />
      <OrdersBackHeader
        title={`订单 ${order.orderNo}`}
        description={`${order.initiatorName} · ${order.team} / ${order.techGroup}`}
        actions={
          <div
            id="approval"
            className="flex flex-wrap items-center justify-end gap-2 scroll-mt-20"
          >
            <Badge
              variant={order.status === "REJECTED" ? "destructive" : "default"}
            >
              {statusLabels[order.status]}
            </Badge>
            {order.isWorkshopFee && (
              <Badge variant="secondary">工坊加工费</Badge>
            )}
            {!order.isWorkshopFee && (
              <>
                <OrderActions
                  orderId={order.id}
                  status={order.status}
                  order={orderScope}
                  userRoles={userRoles}
                  canApproveManagement={canApproveManagement}
                  hasSignature={hasSignature}
                />
                <OrderDraftActions
                  orderId={order.id}
                  status={order.status}
                  userOpenId={actionOpenId}
                  initiatorOpenId={order.initiator.openId}
                  hasSignature={hasSignature}
                />
                {canNotifyApprover ? (
                  <ProcurementNotifyApproverButton
                    orderId={order.id}
                    currentHandler={currentHandler}
                    targetLabel={
                      order.status === "PENDING_APPLICANT_DOCS"
                        ? "applicant"
                        : "approver"
                    }
                  />
                ) : null}
                <OrderReimbursementActions
                  orderId={order.id}
                  items={order.items.map((item) => ({
                    id: item.id,
                    name: item.name,
                    spec: item.spec,
                    quantity: item.quantity,
                    unitPrice: item.unitPrice,
                    photoPath: item.photoPath,
                  }))}
                  status={order.status}
                  orderScope={orderScope}
                  userRoles={userRoles}
                  userOpenId={actionOpenId}
                  initiatorOpenId={order.initiator.openId}
                  attachments={attachments}
                  canViewAttachments={canViewAttachments}
                  rejectionReason={order.rejectionReason}
                  orderStatus={order.status}
                  rejectedByName={order.rejectedByName}
                  rejectedAt={order.rejectedAt}
                />
                <ReimbursementLifecycleActions
                  orderId={order.id}
                  status={order.status}
                  userOpenId={actionOpenId}
                  initiatorOpenId={order.initiator.openId}
                  isSuperAdmin={admin}
                />
              </>
            )}
            <PurchaseOrderDeleteByAdminButton
              orderId={order.id}
              isSuperAdmin={admin}
            />
          </div>
        }
      />
      <ProcurementPageLayout className="max-w-4xl space-y-3">
        <div className="space-y-2">
          {shouldShowProcurementRejectionNotice(
            order.status,
            order.rejectionReason,
          ) ? (
            <OrderRejectionNotice
              reason={order.rejectionReason!}
              status={order.status}
              rejectedByName={order.rejectedByName}
              rejectedAt={order.rejectedAt}
            />
          ) : null}
          {canWithdrawForEdit ? (
            <p className="text-sm text-muted-foreground">
              老师审核通过前，你可点击「修改清单」编辑采购明细并重新提交，已进行的审批将清零。
            </p>
          ) : null}
        </div>
        {order.status === "MANAGEMENT_REVIEW" && (
          <Card className="gap-0 py-0">
            <CardContent className="flex flex-wrap gap-4 py-3 text-sm">
              {currentApprovals.map((approval) => (
                <span key={approval.id} className="inline-flex items-center gap-1.5 [overflow-wrap:anywhere]">
                  {approval.approvedAt ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" />
                  ) : (
                    <CircleDashed className="h-4 w-4 shrink-0 text-muted-foreground" />
                  )}
                  {approval.approverName}（{approval.techGroups}）：{approval.approvedAt ? "已通过" : "待审核"}
                </span>
              ))}
              {currentApprovals.length === 0 && <span>本轮暂无有效组长，请联系管理员退回后重新提交。</span>}
            </CardContent>
          </Card>
        )}
        {order.status === "REIMBURSEMENT_CLOSED" && order.reimbursementClosedReason && (
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">报销关闭原因：{order.reimbursementClosedReason}</p>
        )}

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Info className="h-4 w-4 text-primary" />
              基本信息
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 [overflow-wrap:anywhere] sm:grid-cols-2">
            <p>
              <span className="text-muted-foreground">发起人：</span>
              {order.initiatorName}
            </p>
            <p>
              <span className="text-muted-foreground">车组：</span>
              {order.team}
            </p>
            <p>
              <span className="text-muted-foreground">技术组：</span>
              {order.techGroup}
            </p>
            <p>
              <span className="text-muted-foreground">总价：</span>¥
              {order.totalPrice.toFixed(2)}
            </p>
            <p>
              <span className="text-muted-foreground">创建时间：</span>
              {order.createdAt.toLocaleString("zh-CN")}
            </p>
            <p>
              <span className="text-muted-foreground">更新时间：</span>
              {order.updatedAt.toLocaleString("zh-CN")}
            </p>
          </CardContent>
        </Card>

        <OrderAttachmentsCard order={order} canView={canViewAttachments} />

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ListOrdered className="h-4 w-4 text-primary" />
              采购明细
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table className={`${styles.cards} ${styles.readableTable}`} aria-label="采购明细" role="table">
              <TableHeader>
                <TableRow>
                  <TableHead>物品名称</TableHead>
                  <TableHead>规格</TableHead>
                  <TableHead>种类</TableHead>
                  <TableHead>加工商</TableHead>
                  <TableHead>链接/图片</TableHead>
                  <TableHead>数量</TableHead>
                  <TableHead>单价</TableHead>
                  <TableHead>小计</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell data-wide data-label="物品名称">{item.name}</TableCell>
                    <TableCell data-wide data-label="规格">{item.spec}</TableCell>
                    <TableCell data-label="种类">
                      {formatPurchaseItemKind(item.itemKind)}
                    </TableCell>
                    <TableCell data-label="加工商">{item.processingVendor || "—"}</TableCell>
                    <TableCell data-wide data-label="链接/图片">
                      <PurchaseItemReferenceCell
                        itemKind={item.itemKind}
                        purchaseLink={item.purchaseLink}
                        referenceImagePath={item.referenceImagePath}
                        referenceImagePaths={item.referenceImagePaths}
                      />
                    </TableCell>
                    <TableCell data-label="数量">{item.quantity}</TableCell>
                    <TableCell data-label="单价">¥{item.unitPrice.toFixed(2)}</TableCell>
                    <TableCell data-label="小计">
                      ¥{(item.quantity * item.unitPrice).toFixed(2)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </ProcurementPageLayout>
    </>
  );
}
