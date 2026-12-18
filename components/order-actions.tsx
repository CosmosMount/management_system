"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { approveManagementReview } from "@/app/actions/approveManagementReview";
import { rejectProcurementOrder } from "@/app/actions/rejectOrder";
import { updateOrderStatus } from "@/app/actions/updateOrderStatus";
import { ProcurementRejectDialog } from "@/components/procurement-reject-dialog";
import { SignatureRequiredDialog } from "@/components/signature-required-dialog";
import { Button } from "@/components/ui/button";
import { OrderStatus, type PurchaseApprovalKind } from "@prisma/client";
import {
  canApproveOrder,
  canRejectProcurement,
  getStatusTransition,
  roleLabels,
  type OrderScope,
  type UserRoleRecord,
} from "@/lib/permissions-client";

type Props = {
  orderId: string;
  status: OrderStatus;
  statusEnteredAt: string;
  order: OrderScope;
  userRoles: UserRoleRecord[];
  purchaseApprovalKind: PurchaseApprovalKind | null;
  hasSignature: boolean;
};

export function OrderActions({
  orderId,
  status,
  statusEnteredAt,
  order,
  userRoles,
  purchaseApprovalKind,
  hasSignature,
}: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [loading, setLoading] = useState(false);
  const [signatureDialogOpen, setSignatureDialogOpen] = useState(false);
  const canApproveManagement = purchaseApprovalKind !== null;

  const canReject = status === OrderStatus.MANAGEMENT_REVIEW
    ? (userRoles.some((role) => role.role === "SUPER_ADMIN") || canApproveManagement)
    : canRejectProcurement(status, userRoles, order);
  const signatureRequired = status === OrderStatus.MANAGEMENT_REVIEW
    ? canApproveManagement
    : status === OrderStatus.TEACHER_REVIEW && canApproveOrder(status, userRoles, order);

  function guardApprove(action: () => void) {
    if (signatureRequired && !hasSignature) {
      setSignatureDialogOpen(true);
      return;
    }
    action();
  }

  if (status === OrderStatus.MANAGEMENT_REVIEW) {
    if (!canApproveManagement && !canReject) return null;

    function handleManagementApprove() {
      setLoading(true);
      startTransition(async () => {
        try {
          const result = await approveManagementReview(orderId, statusEnteredAt);
          toast.success(result.message);
          router.refresh();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "操作失败");
        } finally {
          setLoading(false);
        }
      });
    }

    async function handleReject(reason: string, outcome: "terminate" | "resubmit") {
      try {
        await rejectProcurementOrder({ orderId, reason, outcome, statusEnteredAt });
        toast.success(
          outcome === "terminate" ? "已驳回，已通知采购人" : "已退回草稿，已通知采购人修改",
        );
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "操作失败");
        throw err;
      }
    }

    return (
      <>
        <div className="flex flex-wrap gap-2">
          {canApproveManagement && (
            <Button
              onClick={() => guardApprove(handleManagementApprove)}
              disabled={pending || loading}
              size="sm"
              className="border-success-border bg-success-soft text-success hover:bg-success-soft/70 focus-visible:border-success focus-visible:ring-success/20"
            >
              {purchaseApprovalKind === "MANAGEMENT" ? "管理通过" : "技术组组长通过"}
            </Button>
          )}
          {canReject && (
            <ProcurementRejectDialog
              stage="approval"
              title="驳回采购申请"
              reasonLabel="驳回说明"
              disabled={pending || loading}
              onConfirm={handleReject}
            />
          )}
        </div>
        <SignatureRequiredDialog
          open={signatureDialogOpen}
          onOpenChange={setSignatureDialogOpen}
        />
      </>
    );
  }

  const canApprove = canApproveOrder(
    status,
    userRoles,
    order,
  );

  if (!canApprove && !canReject) return null;

  const transition = getStatusTransition(status);
  const label = transition
    ? `${roleLabels[transition.role]}通过`
    : "通过";

  function handleApprove() {
    setLoading(true);
    startTransition(async () => {
      try {
        await updateOrderStatus(orderId, statusEnteredAt);
        toast.success("操作成功");
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "操作失败");
      } finally {
        setLoading(false);
      }
    });
  }

  async function handleReject(reason: string, outcome: "terminate" | "resubmit") {
    try {
      await rejectProcurementOrder({ orderId, reason, outcome, statusEnteredAt });
      toast.success(
        outcome === "terminate" ? "已驳回，已通知采购人" : "已退回草稿，已通知采购人修改",
      );
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
      throw err;
    }
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {canApprove && (
          <Button
            onClick={() => guardApprove(handleApprove)}
            disabled={pending || loading}
            size="sm"
          >
            {label}
          </Button>
        )}
        {canReject && (
          <ProcurementRejectDialog
            stage="approval"
            title="驳回采购申请"
            reasonLabel="驳回说明"
            disabled={pending || loading}
            onConfirm={handleReject}
          />
        )}
      </div>
      <SignatureRequiredDialog
        open={signatureDialogOpen}
        onOpenChange={setSignatureDialogOpen}
      />
    </>
  );
}
