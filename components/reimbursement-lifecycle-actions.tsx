"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { OrderStatus } from "@prisma/client";
import { closeReimbursement, saveReimbursementAssignee, searchReimbursementAssignees } from "@/app/actions/reimbursementLifecycle";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AsyncCombobox } from "@/components/entity-picker/async-combobox";
import { Label } from "@/components/ui/label";

type Props = {
  orderId: string;
  status: OrderStatus;
  userOpenId?: string;
  initiatorOpenId: string;
  isSuperAdmin: boolean;
  updatedAt: string;
  reimbursementAccountId: string | null;
};

const CLOSEABLE: OrderStatus[] = [
  "PURCHASE_APPROVED", "PENDING_APPLICANT_DOCS", "PENDING_FINANCE_REVIEW", "PENDING_APPLICANT_CONFIRM",
];

export function ReimbursementLifecycleActions({ orderId, status, userOpenId, initiatorOpenId, isSuperAdmin, updatedAt, reimbursementAccountId }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [countsAsCompleted, setCountsAsCompleted] = useState<string>("");
  const [assignOpen, setAssignOpen] = useState(false);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [assignmentVersion, setAssignmentVersion] = useState(updatedAt);
  const loadOptions = useCallback(async ({ query, cursor }: { query: string; cursor?: string | null }) => {
    const offset = Number(cursor ?? 0);
    const result = await searchReimbursementAssignees({ orderId, query, offset });
    return { items: result.items, hasMoreByQuery: result.hasMore, nextCursor: result.hasMore ? String(offset + 50) : null };
  }, [orderId]);
  const resolveOptions = useCallback(async (ids: string[]) =>
    (await searchReimbursementAssignees({ orderId, ids })).items, [orderId]);
  const showAssign = !!userOpenId && userOpenId === initiatorOpenId &&
    ["PURCHASE_APPROVED", "PENDING_APPLICANT_DOCS", "PENDING_FINANCE_REVIEW"].includes(status);
  const showStart = status === "PURCHASE_APPROVED" && userOpenId === initiatorOpenId;
  const showClose = isSuperAdmin && CLOSEABLE.includes(status);
  if (!showAssign && !showClose) return null;

  async function handleStart() {
    setBusy(true);
    try {
      await saveReimbursementAssignee({ orderId, accountId: accountId!, expectedUpdatedAt: assignmentVersion, start: showStart });
      toast.success(showStart ? "报销已发起，请上传发票和实物照片" : "报销员已更新");
      setAssignOpen(false);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "发起报销失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleClose() {
    if (!reason.trim() || !countsAsCompleted) return;
    setBusy(true);
    try {
      await closeReimbursement({ orderId, reason, countsAsCompleted: countsAsCompleted === "completed" });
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
      {showAssign && (
        <Dialog open={assignOpen} onOpenChange={(next) => {
          if (busy) return;
          if (next) { setAccountId(reimbursementAccountId); setAssignmentVersion(updatedAt); }
          setAssignOpen(next);
        }}>
          <DialogTrigger render={<Button size="sm" variant={showStart ? "default" : "outline"} disabled={busy}>
            {showStart ? "发起报销" : reimbursementAccountId ? "更换报销员" : "指定报销员"}
          </Button>} />
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>{showStart ? "发起报销" : "指定报销员"}</DialogTitle>
              <DialogDescription>由采购人选择在职成员负责本单报销，可以选择自己。报销员提交截图后不能更换。</DialogDescription>
            </DialogHeader>
            <div className="min-w-0 space-y-2">
              <Label htmlFor={`reimburser-${orderId}`}>报销员</Label>
              <AsyncCombobox
                inputId={`reimburser-${orderId}`} ariaLabel="报销员"
                scopeKey={`reimburser:${orderId}:${assignmentVersion}`} value={accountId} onValueChange={setAccountId}
                loadOptions={loadOptions} resolveOptions={resolveOptions}
                getOptionLabel={(option) => option.isSelf ? `${option.name}（自己）` : option.name}
                renderOption={(option) => <span className="break-words">{option.name}{option.isSelf ? "（自己）" : ""}</span>}
                placeholder="搜索并选择报销员" disabled={busy} required openOnFocus={false}
              />
            </div>
            <Button disabled={busy || !accountId} onClick={handleStart}>
              {busy ? "保存中…" : showStart ? "确认发起报销" : "保存报销员"}
            </Button>
          </DialogContent>
        </Dialog>
      )}
      {showClose && (
        <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
          <DialogTrigger render={<Button size="sm" variant="outline" disabled={busy}>关闭报销</Button>} />
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>关闭报销</DialogTitle>
              <DialogDescription>关闭后申请人无法继续提交，原审批和附件记录仍保留。</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label>关闭后支出统计</Label>
              <div role="radiogroup" aria-label="关闭后支出统计" className="space-y-2">
                <label className="flex items-center gap-2"><input type="radio" name={`close-spend-${orderId}`} value="completed" checked={countsAsCompleted === "completed"} onChange={() => setCountsAsCompleted("completed")} />计入已完成支出</label>
                <label className="flex items-center gap-2"><input type="radio" name={`close-spend-${orderId}`} value="excluded" checked={countsAsCompleted === "excluded"} onChange={() => setCountsAsCompleted("excluded")} />关闭但不计入支出</label>
              </div>
              <Label htmlFor={`close-reimbursement-${orderId}`}>关闭原因</Label>
              <textarea
                id={`close-reimbursement-${orderId}`}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                rows={3}
                className="w-full rounded-md border bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-invalid={reason.length > 0 && !reason.trim()}
              />
            </div>
            <Button disabled={busy || !reason.trim() || !countsAsCompleted} onClick={handleClose}>确认关闭</Button>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
