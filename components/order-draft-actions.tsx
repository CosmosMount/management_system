"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { submitDraftOrder } from "@/app/actions/updateOrder";
import { withdrawProcurementOrderForEdit } from "@/app/actions/withdrawProcurementOrder";
import { SignatureRequiredDialog } from "@/components/signature-required-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import type { OrderStatus } from "@prisma/client";
import { getActionErrorMessage } from "@/lib/action-error-message";
import { canEditDraftOrder } from "@/lib/permissions-client";
import { cn } from "@/lib/utils";
import { routes } from "@/lib/routes";

type Props = {
  orderId: string;
  updatedAt: string;
  canWithdraw: boolean;
  status: OrderStatus;
  userOpenId?: string;
  initiatorOpenId: string;
  hasSignature: boolean;
};

export function OrderDraftActions({
  orderId,
  updatedAt,
  canWithdraw,
  status,
  userOpenId,
  initiatorOpenId,
  hasSignature,
}: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [loading, setLoading] = useState(false);
  const [signatureDialogOpen, setSignatureDialogOpen] = useState(false);

  const isDraft = canEditDraftOrder(status, userOpenId, initiatorOpenId);
  if (!isDraft && !canWithdraw) return null;

  function handleSubmit() {
    if (!hasSignature) {
      setSignatureDialogOpen(true);
      return;
    }

    setLoading(true);
    startTransition(async () => {
      try {
        await submitDraftOrder(orderId);
        toast.success("申请已提交");
        router.replace(
          `${routes.procurement.detail(orderId)}?focus=approval&from=submit#approval`,
        );
        router.refresh();
      } catch (err) {
        toast.error(getActionErrorMessage(err, "提交失败"));
      } finally {
        setLoading(false);
      }
    });
  }

  function handleWithdrawForEdit() {
    setLoading(true);
    startTransition(async () => {
      try {
        await withdrawProcurementOrderForEdit(orderId, updatedAt);
        toast.success("已撤回为草稿，可修改后重新提交");
        router.push(routes.procurement.edit(orderId));
        router.refresh();
      } catch (err) {
        toast.error(getActionErrorMessage(err, "撤回失败"));
      } finally {
        setLoading(false);
      }
    });
  }

  return (
    <div className="flex flex-wrap gap-2">
      {canWithdraw ? (
        <Dialog>
          <DialogTrigger render={<Button variant="outline" size="sm" disabled={pending || loading} />}>
            撤回并编辑
          </DialogTrigger>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>确认撤回并编辑？</DialogTitle>
              <DialogDescription>
                订单将返回草稿，保留原单号和采购明细，重新提交后需重新审批。
                {status === "PENDING_APPLICANT_DOCS" && "再次发起报销时需重新选择报销员。"}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" disabled={pending || loading} />}>取消</DialogClose>
              <Button onClick={handleWithdrawForEdit} disabled={pending || loading}>
                {pending || loading ? "撤回中…" : "确认撤回并编辑"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : (
        <Link
          href={routes.procurement.edit(orderId)}
          className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
        >
          继续编辑
        </Link>
      )}
      {isDraft ? (
        <Button
          size="sm"
          onClick={handleSubmit}
          disabled={pending || loading}
        >
          提交申请
        </Button>
      ) : null}
      <SignatureRequiredDialog
        open={signatureDialogOpen}
        onOpenChange={setSignatureDialogOpen}
        purpose="initiate"
      />
    </div>
  );
}
