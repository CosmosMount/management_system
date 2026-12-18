"use client";

import { Fragment, useState } from "react";
import { OrderStatusBadge } from "@/components/order-status-badge";
import Link from "next/link";
import { ChevronDown, ChevronRight, FileText } from "lucide-react";
import { OrderActions } from "@/components/order-actions";
import { OrderDraftActions } from "@/components/order-draft-actions";
import { PurchaseOrderDeleteButton } from "@/components/admin-delete-actions";
import { OrderReimbursementActions } from "@/components/order-reimbursement-actions";
import { ReimbursementLifecycleActions } from "@/components/reimbursement-lifecycle-actions";
import styles from "@/components/procurement/procurement-responsive.module.css";
import { PurchaseItemReferenceCell } from "@/components/purchase-item-reference-cell";
import { formatPurchaseItemKind } from "@/lib/purchase-item-kind";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { OrderStatus, PurchaseApprovalKind } from "@prisma/client";
import { groupOrderAttachments } from "@/lib/order-attachments";
import { routes } from "@/lib/routes";
import {
  canViewReimbursementAttachments,
  type UserRoleRecord,
} from "@/lib/permissions-client";

export type OrderRow = {
  id: string;
  orderNo: string;
  initiatorName: string;
  initiatorOpenId: string;
  reimbursementOpenId: string | null | undefined;
  reimbursementAccountId: string | null;
  updatedAt: string;
  canWithdraw: boolean;
  team: string;
  techGroup: string;
  totalPrice: number;
  status: OrderStatus;
  statusEnteredAt: string;
  teamApproved: boolean;
  techGroupApproved: boolean;
  purchaseApprovalKind: PurchaseApprovalKind | null;
  invoicePaths: string;
  invoicePath: string | null;
  listDocPath: string | null;
  screenshotPath: string | null;
  createdAt: string;
  items: {
    id: string;
    name: string;
    spec: string;
    itemKind: import("@prisma/client").PurchaseItemKind;
    purchaseLink: string;
    referenceImagePath: string | null;
    referenceImagePaths: string;
    quantity: number;
    unitPrice: number;
  }[];
};

type Props = {
  orders: OrderRow[];
  userRoles: UserRoleRecord[];
  userOpenId?: string;
  hasSignature: boolean;
};

export function OrdersTable({
  orders,
  userRoles,
  userOpenId,
  hasSignature,
}: Props) {
  const [expanded, setExpanded] = useState<string | null>(null);

  if (orders.length === 0) {
    return (
      <p className="py-8 text-center text-muted-foreground">暂无订单</p>
    );
  }

  return (
    <Table className={`${styles.cards} ${styles.readableTable}`} aria-label="采购订单" role="table">
      <TableHeader>
        <TableRow>
          <TableHead className="w-8" />
          <TableHead className="w-[18%]">单号</TableHead>
          <TableHead>发起人</TableHead>
          <TableHead>车组</TableHead>
          <TableHead>技术组</TableHead>
          <TableHead>总价</TableHead>
          <TableHead className="w-[13%]">状态</TableHead>
          <TableHead>创建时间</TableHead>
          <TableHead className="w-[22%]">操作</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {orders.map((order) => {
          const orderScope = { team: order.team, techGroup: order.techGroup, reimbursementOpenId: order.reimbursementOpenId };

          const attachments = groupOrderAttachments(order);
          const canViewAttachments = canViewReimbursementAttachments(
            order.status,
            userRoles,
            orderScope,
            userOpenId,
            order.initiatorOpenId,
          );

          return (
            <Fragment key={order.id}>
              <TableRow data-testid={`procurement-order-${order.id}`}>
                <TableCell className={styles.toggleCell}>
                  <button
                    type="button"
                    onClick={() =>
                      setExpanded(expanded === order.id ? null : order.id)
                    }
                    className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
                    aria-expanded={expanded === order.id}
                    aria-controls={`order-items-${order.id}`}
                    aria-label={`${expanded === order.id ? "收起" : "展开"} ${order.orderNo} 明细`}
                  >
                    {expanded === order.id ? (
                      <ChevronDown className="h-4 w-4" />
                    ) : (
                      <ChevronRight className="h-4 w-4" />
                    )}
                    <span className="md:hidden">{expanded === order.id ? "收起明细" : "展开明细"}</span>
                  </button>
                </TableCell>
                <TableCell data-wide data-label="单号">
                  <Link
                    href={`${routes.procurement.detail(order.id)}`}
                    className="inline-flex items-center gap-1.5 font-medium hover:underline"
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    {order.orderNo}
                  </Link>
                </TableCell>
                <TableCell data-label="发起人">{order.initiatorName}</TableCell>
                <TableCell data-label="车组">{order.team}</TableCell>
                <TableCell data-label="技术组">{order.techGroup}</TableCell>
                <TableCell data-label="总价">¥{order.totalPrice.toFixed(2)}</TableCell>
                <TableCell data-wide data-label="状态">
                  <OrderStatusBadge status={order.status} className="h-auto max-w-full whitespace-normal" />
                </TableCell>
                <TableCell data-wide data-label="创建时间">
                  {new Date(order.createdAt).toLocaleString("zh-CN")}
                </TableCell>
                <TableCell data-wide data-label="操作">
                  <div className="flex flex-wrap items-center gap-2">
                    <OrderDraftActions
                      key={order.updatedAt}
                      orderId={order.id}
                      updatedAt={order.updatedAt}
                      canWithdraw={order.canWithdraw}
                      status={order.status}
                      userOpenId={userOpenId}
                      initiatorOpenId={order.initiatorOpenId}
                      hasSignature={hasSignature}
                    />
                    <OrderActions
                      orderId={order.id}
                      statusEnteredAt={order.statusEnteredAt}
                      status={order.status}
                      order={orderScope}
                      userRoles={userRoles}
                      purchaseApprovalKind={order.purchaseApprovalKind}
                      hasSignature={hasSignature}
                    />
                    <OrderReimbursementActions
                      orderId={order.id}
                      totalPrice={order.totalPrice}
                      items={order.items.map((item) => ({
                        id: item.id,
                        name: item.name,
                        spec: item.spec,
                        quantity: item.quantity,
                        unitPrice: item.unitPrice,
                      }))}
                      status={order.status}
                      orderScope={orderScope}
                      userRoles={userRoles}
                      userOpenId={userOpenId}
                      initiatorOpenId={order.initiatorOpenId}
                      attachments={attachments}
                      canViewAttachments={canViewAttachments}
                    />
                    <ReimbursementLifecycleActions
                      updatedAt={order.updatedAt}
                      reimbursementAccountId={order.reimbursementAccountId}
                      orderId={order.id}
                      status={order.status}
                      userOpenId={userOpenId}
                      initiatorOpenId={order.initiatorOpenId}
                      isSuperAdmin={userRoles.some((role) => role.role === "SUPER_ADMIN")}
                    />
                    <PurchaseOrderDeleteButton orderId={order.id} userRoles={userRoles} />
                  </div>
                </TableCell>
              </TableRow>
              {expanded === order.id && (
                <TableRow>
                  <TableCell colSpan={9} data-wide id={`order-items-${order.id}`} className="bg-muted/30">
                    <div className="space-y-2 p-2">
                      <p className="text-sm font-medium">明细条目</p>
                      <Table className={`${styles.cards} ${styles.readableTable}`} aria-label={`${order.orderNo} 采购明细`} role="table">
                        <TableHeader>
                          <TableRow>
                            <TableHead>物品名称</TableHead>
                            <TableHead>规格</TableHead>
                            <TableHead>种类</TableHead>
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
                              <TableCell data-label="链接/图片">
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
                                ¥
                                {(item.quantity * item.unitPrice).toFixed(2)}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}
