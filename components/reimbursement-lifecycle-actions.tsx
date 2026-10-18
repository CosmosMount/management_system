"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { OrderStatus } from "@prisma/client";
import { closeReimbursement, startReimbursement } from "@/app/actions/reimbursementLifecycle";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

type Props = {
  orderId: string;
  status: OrderStatus;
  userOpenId?: string;
  initiatorOpenId: string;
  isSuperAdmin: boolean;
};

const CLOSEABLE: OrderStatus[] = [
  "PURCHASE_APPROVED", "PENDING_APPLICANT_DOCS", "PENDING_FINANCE_REVIEW", "PENDING_APPLICANT_CONFIRM",
];

export function ReimbursementLifecycleActions({ orderId, status, userOpenId, initiatorOpenId, isSuperAdmin }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const showStart = status === "PURCHASE_APPROVED" && userOpenId === initiatorOpenId;
  const showClose = isSuperAdmin && CLOSEABLE.includes(status);
  if (!showStart && !showClose) return null;

  async function handleStart() {
    setBusy(true);
    try {
      await startReimbursement(orderId);
      toast.success("报销已发起，请上传发票和实物照片");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "发起报销失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleClose() {
    if (!reason.trim()) return;
    setBusy(true);
    try {
      await closeReimbursement({ orderId, reason });
      toast.success("报销已关闭");
      setOpen(false);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "关闭报销失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {showStart && <Button size="sm" disabled={busy} onClick={handleStart}>发起报销</Button>}
      {showClose && (
        <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
          <DialogTrigger render={<Button size="sm" variant="outline" disabled={busy}>关闭报销</Button>} />
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>关闭报销</DialogTitle>
              <DialogDescription>关闭后申请人无法继续提交，原审批和附件记录仍保留。</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor={`close-reimbursement-${orderId}`}>关闭原因</Label>
              <textarea
                id={`close-reimbursement-${orderId}`}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                rows={3}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-invalid={reason.length > 0 && !reason.trim()}
              />
            </div>
            <Button disabled={busy || !reason.trim()} onClick={handleClose}>确认关闭</Button>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
