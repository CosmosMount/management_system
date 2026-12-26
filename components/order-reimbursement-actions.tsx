"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { confirmReimbursement } from "@/app/actions/confirmReimbursement";
import {
  previewReimbursementListDoc,
  uploadApplicantDocs,
} from "@/app/actions/uploadApplicantDocs";
import { rejectProcurementOrder } from "@/app/actions/rejectOrder";
import { uploadFinanceScreenshot } from "@/app/actions/uploadFinanceScreenshot";
import { InlineAttachments } from "@/components/order-attachments";
import { AttachmentFileLink } from "@/components/attachment-file-link";
import { OrderRejectionNotice } from "@/components/procurement/order-rejection-notice";
import { ProcurementRejectDialog } from "@/components/procurement-reject-dialog";
import {
  procurementDialogContentClass,
  procurementDialogDescriptionClass,
  procurementDialogHeaderClass,
  procurementDialogTitleClass,
  procurementVoucherDialogContentClass,
} from "@/components/procurement/procurement-dialog-styles";
import {
  PurchaseLineConfirm,
  type ConfirmedLineItem,
  type PurchaseLineItem,
} from "@/components/purchase-line-confirm";
import {
  IMAGE_UPLOAD_ACCEPT,
  INVOICE_UPLOAD_ACCEPT,
  MAX_INVOICE_COUNT,
} from "@/lib/upload-accept";
import { shouldShowProcurementRejectionNotice } from "@/lib/procurement-rejection";
import { MAX_REIMBURSEMENT_PHOTO_COUNT, resolvePurchaseLinePhotoPaths, resolvePurchaseLinePhotoSources } from "@/lib/purchase-line-photos";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StagedUploadProgress, useStagedUploadQueue } from "@/components/staged-upload-queue";
import type { OrderStatus } from "@prisma/client";
import type { OrderAttachmentGroups } from "@/lib/order-attachments";
import {
  canConfirmReimbursement,
  canRequestApplicantResubmit,
  canRemoveApplicantInvoices,
  canSupplementApplicantDocs,
  canUploadApplicantDocs,
  canUploadFinanceScreenshot,
  type OrderScope,
  type UserRoleRecord,
} from "@/lib/permissions-client";

type Props = {
  orderId: string;
  totalPrice: number;
  items: PurchaseLineItem[];
  status: OrderStatus;
  orderScope: OrderScope;
  userRoles: UserRoleRecord[];
  userOpenId?: string;
  initiatorOpenId: string;
  attachments: OrderAttachmentGroups;
  canViewAttachments: boolean;
  rejectionReason?: string | null;
  orderStatus?: OrderStatus;
  rejectedByName?: string | null;
  rejectedAt?: Date | null;
};

export function OrderReimbursementActions({
  orderId,
  totalPrice,
  items,
  status,
  orderScope,
  userRoles,
  userOpenId,
  initiatorOpenId,
  attachments,
  canViewAttachments,
  rejectionReason,
  orderStatus,
  rejectedByName,
  rejectedAt,
}: Props) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  const showApplicant = canUploadApplicantDocs(
    status,
    userOpenId,
    initiatorOpenId,
  );
  const showSupplement = canSupplementApplicantDocs(
    status,
    userOpenId,
    initiatorOpenId,
  );
  const showFinance = canUploadFinanceScreenshot(
    status,
    userRoles,
    orderScope,
    userOpenId,
  );
  const showFinanceResubmit = canRequestApplicantResubmit(
    status,
    userRoles,
    orderScope,
    userOpenId,
  );
  const showConfirm = canConfirmReimbursement(
    status,
    userOpenId,
    initiatorOpenId,
  );

  if (
    !showApplicant &&
    !showSupplement &&
    !showFinance &&
    !showFinanceResubmit &&
    !showConfirm
  ) {
    return null;
  }

  return (
    <div className="flex flex-wrap gap-2">
      {(showApplicant || showSupplement) && (
        <div id="upload">
          <ApplicantDocsDialog
            orderId={orderId}
            items={items}
            savedInvoices={attachments.invoices}
            canRemoveInvoices={canRemoveApplicantInvoices(status, userOpenId, initiatorOpenId)}
            mode={showApplicant ? "submit" : "supplement"}
            loading={loading}
            setLoading={setLoading}
            onDone={() => router.refresh()}
            rejectionReason={rejectionReason}
            orderStatus={orderStatus}
            rejectedByName={rejectedByName}
            rejectedAt={rejectedAt}
          />
        </div>
      )}
      {showFinance && (
        <FinanceScreenshotDialog
          orderId={orderId}
          attachments={attachments}
          canViewAttachments={canViewAttachments}
          loading={loading}
          setLoading={setLoading}
          onDone={() => router.refresh()}
        />
      )}
      {showFinanceResubmit && (
        <ProcurementRejectDialog
          stage="finance"
          title="驳回报销资料"
          reasonLabel="说明"
          disabled={loading}
          onConfirm={async (reason, outcome) => {
            setLoading(true);
            try {
              await rejectProcurementOrder({ orderId, reason, outcome });
              toast.success(
                outcome === "terminate"
                  ? "已终止报销流程"
                  : "已通知采购人重新提交资料",
              );
              router.refresh();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "操作失败");
              throw err;
            } finally {
              setLoading(false);
            }
          }}
        />
      )}
      {showConfirm && (
        <div id="confirm">
          <ConfirmReimbursementDialog
          orderId={orderId}
          totalPrice={totalPrice}
          items={items}
          loading={loading}
          setLoading={setLoading}
          onDone={() => router.refresh()}
        />
        </div>
      )}
    </div>
  );
}

function ApplicantDocsDialog({
  orderId,
  items,
  savedInvoices,
  canRemoveInvoices,
  mode,
  loading,
  setLoading,
  onDone,
  rejectionReason,
  orderStatus,
  rejectedByName,
  rejectedAt,
}: {
  orderId: string;
  items: PurchaseLineItem[];
  savedInvoices: string[];
  canRemoveInvoices: boolean;
  mode: "submit" | "supplement";
  loading: boolean;
  setLoading: (v: boolean) => void;
  onDone: () => void;
  rejectionReason?: string | null;
  orderStatus?: OrderStatus;
  rejectedByName?: string | null;
  rejectedAt?: Date | null;
}) {
  const [open, setOpen] = useState(false);
  const uploadQueue = useStagedUploadQueue(orderId);
  const [invoiceUploadIds, setInvoiceUploadIds] = useState<string[]>([]);
  const [photoUploadIds, setPhotoUploadIds] = useState<Record<string, string[]>>({});
  const [confirmedItems, setConfirmedItems] = useState<ConfirmedLineItem[]>(
    [],
  );
  const [lineErrors, setLineErrors] = useState<
    Record<string, Partial<Record<"name" | "spec" | "quantity" | "photo", string>>>
  >({});
  const [invoiceError, setInvoiceError] = useState("");
  const [removedInvoicePaths, setRemovedInvoicePaths] = useState<string[]>([]);
  const retainedInvoiceCount = savedInvoices.filter((filePath) => !removedInvoicePaths.includes(filePath)).length;
  const [listError, setListError] = useState("");
  const hasSavedDocs =
    savedInvoices.length > 0 || items.some((item) => resolvePurchaseLinePhotoPaths(item).length > 0);
  const isSupplement = mode === "supplement";
  const triggerLabel = isSupplement
    ? "修改凭证"
    : hasSavedDocs
      ? "修改凭证"
      : "上传凭证";
  const title = isSupplement
    ? "修改 / 补充报销凭证"
    : hasSavedDocs
      ? "修改报销凭证"
      : "上传报销凭证";
  const description = isSupplement
    ? "可增删整行、修改名称/规格/数量/价格，并补充发票；多行可共用实物照片。不会重新走审批"
    : hasSavedDocs
      ? "可增删整行并修改物品条目；可上传新照片或复用其他行的照片"
      : "核对明细后上传实物照片，每行可选多张，多行可共用一组；Word 验收清单会在图片下方标注对应行号";
  const submitLabel = isSupplement ? "保存修改" : "提交给报销员";
  const successMessage = isSupplement
    ? "凭证已更新"
    : "凭证已提交，验收清单已自动生成";

  function handleOpenChange(nextOpen: boolean) {
    if (loading) return;
    if (!nextOpen) {
      uploadQueue.discardAll();
      setInvoiceUploadIds([]);
      setPhotoUploadIds({});
      setOpen(false);
      return;
    }
    setOpen(true);
    setRemovedInvoicePaths([]);
    setLineErrors({});
    setInvoiceError("");
    setListError("");
    setInvoiceUploadIds([]);
    setPhotoUploadIds({});
    setConfirmedItems(
      items.map((item) => ({
        id: item.id,
        name: item.name,
        spec: item.spec,
        quantity: item.quantity,
        lineTotal: Math.round(item.quantity * item.unitPrice * 100) / 100,
      })),
    );
  }

  async function handleSubmit() {
    if (loading) return;
    const form = document.getElementById(
      `applicant-docs-${orderId}`,
    ) as HTMLFormElement | null;
    if (!form) return;

    const nextLineErrors: Record<
      string,
      Partial<Record<"name" | "spec" | "quantity" | "photo", string>>
    > = {};
    let nextListError = "";
    let nextInvoiceError = "";
    if (confirmedItems.length === 0) nextListError = "请至少保留一行采购明细";
    for (const item of confirmedItems) {
      if (!item.name.trim()) {
        nextLineErrors[item.id] = { ...nextLineErrors[item.id], name: "物品名称不能为空" };
      }
      if (!item.spec.trim()) {
        nextLineErrors[item.id] = { ...nextLineErrors[item.id], spec: `「${item.name || "未命名物品"}」规格不能为空` };
      }
      if (!Number.isInteger(item.quantity) || item.quantity < 1) {
        nextLineErrors[item.id] = { ...nextLineErrors[item.id], quantity: `「${item.name || "未命名物品"}」数量至少为 1` };
      }
    }

    const invoiceInput = form.querySelector(
      'input[name="invoices"]',
    ) as HTMLInputElement | null;
    const newInvoiceCount = invoiceInput?.files?.length ?? 0;
    if (newInvoiceCount + retainedInvoiceCount === 0) {
      nextInvoiceError = "请至少上传一张发票";
    } else if (newInvoiceCount + retainedInvoiceCount > MAX_INVOICE_COUNT) {
      nextInvoiceError = `发票最多上传 ${MAX_INVOICE_COUNT} 张`;
    }

    const existingById = new Map(items.map((item) => [item.id, item]));
    const photoSources = resolvePurchaseLinePhotoSources(confirmedItems);
    for (const item of confirmedItems) {
      if (photoSources.get(item.id) !== item.id) continue;
      const existing = existingById.get(item.id);
      const photoInput = form.querySelector(
        `input[name="photo-${item.id}"]`,
      ) as HTMLInputElement | null;
      const newPhotos = Array.from(photoInput?.files ?? []);
      if (newPhotos.length > MAX_REIMBURSEMENT_PHOTO_COUNT) {
        nextLineErrors[item.id] = { ...nextLineErrors[item.id], photo: `每行或共用组最多上传 ${MAX_REIMBURSEMENT_PHOTO_COUNT} 张实物照片` };
      } else if (newPhotos.some((file) => file.size > 20 * 1024 * 1024)) {
        nextLineErrors[item.id] = { ...nextLineErrors[item.id], photo: "单张照片不能超过 20MB" };
      } else if (newPhotos.length === 0 && resolvePurchaseLinePhotoPaths(existing).length === 0) {
        nextLineErrors[item.id] = { ...nextLineErrors[item.id], photo: `请为「${item.name || "未命名物品"}」上传至少一张实物照片` };
      }
    }

    setLineErrors(nextLineErrors);
    setInvoiceError(nextInvoiceError);
    setListError(nextListError);
    const firstLineError = confirmedItems.find((item) => nextLineErrors[item.id]);
    if (nextListError || firstLineError || nextInvoiceError) {
      requestAnimationFrame(() => {
        if (nextListError) {
          document.getElementById(`purchase-lines-${orderId}`)?.focus();
          return;
        }
        if (firstLineError) {
          const fields = nextLineErrors[firstLineError.id];
          const field = fields.name ? "name" : fields.spec ? "spec" : fields.quantity ? "quantity" : "photo";
          document.getElementById(`purchase-line-${firstLineError.id}-${field}`)?.focus();
          return;
        }
        document.getElementById(`invoices-${orderId}`)?.focus();
      });
      return;
    }

    if (!uploadQueue.summary.complete) {
      toast.error(uploadQueue.summary.failed ? "请重试失败的文件后再提交" : "文件仍在上传，请稍候");
      return;
    }

    setLoading(true);
    try {
      const formData = new FormData(form);
      for (const [key, value] of Array.from(formData.entries())) {
        if (value instanceof File) formData.delete(key);
      }
      formData.set("orderId", orderId);
      formData.set("confirmedItems", JSON.stringify(confirmedItems));
      formData.set("removedInvoicePaths", JSON.stringify(removedInvoicePaths));
      formData.set(
        "stagedInvoiceIds",
        JSON.stringify(invoiceUploadIds.map((localId) => uploadQueue.getStagedId(localId)).filter((id): id is string => Boolean(id))),
      );
      const stagedPhotoIds = Object.fromEntries(
        Object.entries(photoUploadIds).map(([itemId, localIds]) => [
          itemId,
          localIds.map((localId) => uploadQueue.getStagedId(localId)).filter((id): id is string => Boolean(id)),
        ]),
      );
      formData.set("stagedPhotoIds", JSON.stringify(stagedPhotoIds));
      await uploadApplicantDocs(formData);
      uploadQueue.forgetAll();
      toast.success(successMessage);
      setOpen(false);
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
    } finally {
      setLoading(false);
    }
  }

  async function handlePreview() {
    if (confirmedItems.length === 0) {
      setListError("请先确认采购明细");
      requestAnimationFrame(() => document.getElementById(`purchase-lines-${orderId}`)?.focus());
      return;
    }
    setLoading(true);
    try {
      const result = await previewReimbursementListDoc({
        orderId,
        confirmedItems,
      });
      const blob = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(
        new Blob([blob], {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = result.fileName;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("预览文件已下载（新选择的照片将在提交后嵌入）");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "生成失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger
        render={
          <Button size="sm" variant="secondary">
            {triggerLabel}
          </Button>
        }
      />
      <DialogContent className={procurementVoucherDialogContentClass}>
        <DialogHeader className={procurementDialogHeaderClass}>
          <DialogTitle className={procurementDialogTitleClass}>
            {title}
          </DialogTitle>
          <DialogDescription className={procurementDialogDescriptionClass}>
            {description}
          </DialogDescription>
        </DialogHeader>
        <form id={`applicant-docs-${orderId}`} className="w-full max-w-full space-y-3">
          {orderStatus &&
          shouldShowProcurementRejectionNotice(orderStatus, rejectionReason) ? (
            <OrderRejectionNotice
              variant="inline"
              reason={rejectionReason!}
              status={orderStatus}
              rejectedByName={rejectedByName}
              rejectedAt={rejectedAt}
            />
          ) : null}
          <div id={`purchase-lines-${orderId}`} tabIndex={-1}>
            <PurchaseLineConfirm
              items={items}
              editable
              showPhotoUpload
              allowRowEdit
              errors={lineErrors}
              onFieldChange={(itemId, field) =>
                setLineErrors((current) => {
                  if (!current[itemId]?.[field]) return current;
                  const row = { ...current[itemId] };
                  delete row[field];
                  const next = { ...current };
                  if (Object.keys(row).length) next[itemId] = row;
                  else delete next[itemId];
                  return next;
                })
              }
              onChange={(nextItems) => {
                setConfirmedItems(nextItems);
                if (nextItems.length) setListError("");
              }}
              onPhotoFilesChange={(itemId, files) => {
                const localIds = uploadQueue.replace(`photo-${itemId}`, files, "item-photo");
                setPhotoUploadIds((current) => ({ ...current, [itemId]: localIds }));
              }}
            />
            <FieldError id={`purchase-lines-${orderId}-error`} messages={listError} className="mt-2" />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`invoices-${orderId}`}>
              发票（可多选
              {savedInvoices.length > 0
                ? isSupplement
                  ? "，新增将追加到已上传发票后"
                  : "，不选则保留已上传"
                : ""}
              ）
            </Label>
            {savedInvoices.length > 0 ? (
              <ul className="space-y-1 rounded-md border bg-muted/30 p-2">
                {savedInvoices.map((filePath, index) => {
                  const removed = removedInvoicePaths.includes(filePath);
                  return (
                    <li key={filePath} className="flex min-w-0 flex-wrap items-center gap-2" data-testid="saved-invoice">
                      <div className={`min-w-0 flex-1 [overflow-wrap:anywhere] ${removed ? "opacity-60 line-through" : ""}`}>
                        <AttachmentFileLink filePath={filePath} />
                      </div>
                      {removed && <span className="text-xs text-muted-foreground">待删除</span>}
                      {canRemoveInvoices && (
                        <Button
                          type="button" size="sm" variant="outline" disabled={loading}
                          aria-label={`${removed ? "撤销删除" : "删除"}第 ${index + 1} 张发票`}
                          onClick={() => {
                            setRemovedInvoicePaths((current) => removed
                              ? current.filter((value) => value !== filePath)
                              : [...current, filePath]);
                            setInvoiceError("");
                          }}
                        >
                          {removed ? "撤销删除" : "删除"}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {canRemoveInvoices && savedInvoices.length > 0 && (
              <p className="text-xs text-muted-foreground" aria-live="polite">
                保留 {retainedInvoiceCount} 张已上传发票，{removedInvoicePaths.length} 张待删除。删除在保存后生效，保存前可撤销；最终至少保留一张发票。
              </p>
            )}
            <Input
              id={`invoices-${orderId}`}
              name="invoices"
              type="file"
              accept={INVOICE_UPLOAD_ACCEPT}
              multiple
              required={retainedInvoiceCount === 0}
              disabled={loading}
              aria-invalid={Boolean(invoiceError)}
              aria-describedby={invoiceError ? `invoices-${orderId}-error` : undefined}
              onChange={(event) => {
                setInvoiceError("");
                setInvoiceUploadIds(uploadQueue.replace("invoices", Array.from(event.target.files ?? []), "invoice"));
              }}
            />
            <FieldError id={`invoices-${orderId}-error`} messages={invoiceError} />
          </div>
          <StagedUploadProgress
            entries={uploadQueue.entries}
            summary={uploadQueue.summary}
            onRetry={uploadQueue.retry}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={loading} onClick={handlePreview}>
              预览清单（不含新照片）
            </Button>
            <Button type="button" disabled={loading || !uploadQueue.summary.complete} onClick={handleSubmit}>
              {submitLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ConfirmReimbursementDialog({
  orderId,
  totalPrice,
  items,
  loading,
  setLoading,
  onDone,
}: {
  orderId: string;
  totalPrice: number;
  items: PurchaseLineItem[];
  loading: boolean;
  setLoading: (v: boolean) => void;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState({ totalPrice, items });

  async function handleConfirm() {
    setLoading(true);
    try {
      await confirmReimbursement(orderId, true, confirmation.totalPrice);
      toast.success("已确认收款，报销流程完成");
      setOpen(false);
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (loading) return;
      if (next) setConfirmation({ totalPrice, items });
      setOpen(next);
    }}>
      <DialogTrigger
        render={<Button size="sm" disabled={loading}>确认收款</Button>}
      />
      <DialogContent className={procurementDialogContentClass}>
        <DialogHeader className={procurementDialogHeaderClass}>
          <DialogTitle className={procurementDialogTitleClass}>
            确认收款
          </DialogTitle>
          <DialogDescription className={procurementDialogDescriptionClass}>
            请核对以下报销金额，并确认款项已全部实际到账。尚未到账时请关闭此窗口，收到款项后再确认。
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm font-medium tabular-nums">本次确认收款金额：¥{confirmation.totalPrice.toFixed(2)}</p>
        <PurchaseLineConfirm items={confirmation.items} />
        <Button disabled={loading} onClick={handleConfirm}>
          {loading ? "确认中…" : "确认已收款，完成报销"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function FinanceScreenshotDialog({
  orderId,
  attachments,
  canViewAttachments,
  loading,
  setLoading,
  onDone,
}: {
  orderId: string;
  attachments: OrderAttachmentGroups;
  canViewAttachments: boolean;
  loading: boolean;
  setLoading: (v: boolean) => void;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [fileError, setFileError] = useState("");
  const uploadQueue = useStagedUploadQueue(orderId);
  const [screenshotUploadIds, setScreenshotUploadIds] = useState<string[]>([]);

  async function handleSubmit() {
    const form = document.getElementById(
      `finance-shot-${orderId}`,
    ) as HTMLFormElement | null;
    if (!form) return;
    const input = form.elements.namedItem("screenshot") as HTMLInputElement | null;
    if (!input?.files?.length) {
      setFileError("请选择报销截图或文件");
      requestAnimationFrame(() => input?.focus());
      return;
    }

    if (!uploadQueue.summary.complete) {
      setFileError(uploadQueue.summary.failed ? "请重试失败的文件" : "文件仍在上传，请稍候");
      return;
    }

    setLoading(true);
    try {
      const formData = new FormData(form);
      for (const [key, value] of Array.from(formData.entries())) {
        if (value instanceof File) formData.delete(key);
      }
      formData.set("orderId", orderId);
      formData.set(
        "stagedScreenshotIds",
        JSON.stringify(screenshotUploadIds.map((localId) => uploadQueue.getStagedId(localId)).filter((id): id is string => Boolean(id))),
      );
      await uploadFinanceScreenshot(formData);
      uploadQueue.forgetAll();
      toast.success("截图已上传，等待采购人确认收款");
      setOpen(false);
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
    } finally {
      setLoading(false);
    }
  }

  return (
      <Dialog open={open} onOpenChange={(nextOpen) => {
        if (loading) return;
        if (!nextOpen) {
          uploadQueue.discardAll();
          setScreenshotUploadIds([]);
        }
        setOpen(nextOpen);
        if (nextOpen) setFileError("");
      }}>
      <DialogTrigger
        render={
          <Button size="sm" variant="secondary">
            上传截图
          </Button>
        }
      />
      <DialogContent className={procurementDialogContentClass}>
        <DialogHeader className={procurementDialogHeaderClass}>
          <DialogTitle className={procurementDialogTitleClass}>
            报销截图
          </DialogTitle>
          <DialogDescription className={procurementDialogDescriptionClass}>
            请先查看采购人上传的发票与清单，再上传报销截图或文件（图片/PDF）
          </DialogDescription>
        </DialogHeader>
        {canViewAttachments && (
          <InlineAttachments groups={attachments} />
        )}
        <form id={`finance-shot-${orderId}`} className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor={`screenshot-${orderId}`}>报销截图或文件</Label>
            <Input
              id={`screenshot-${orderId}`}
              name="screenshot"
              type="file"
              accept={`${INVOICE_UPLOAD_ACCEPT},${IMAGE_UPLOAD_ACCEPT}`}
              required
              aria-invalid={Boolean(fileError)}
              aria-describedby={fileError ? `screenshot-${orderId}-error` : undefined}
              onChange={(event) => {
                setFileError("");
                setScreenshotUploadIds(uploadQueue.replace("screenshot", Array.from(event.target.files ?? []), "screenshot"));
              }}
            />
            <FieldError id={`screenshot-${orderId}-error`} messages={fileError} />
          </div>
          <StagedUploadProgress
            entries={uploadQueue.entries}
            summary={uploadQueue.summary}
            onRetry={uploadQueue.retry}
          />
          <Button type="button" disabled={loading || !uploadQueue.summary.complete} onClick={handleSubmit}>
            提交
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
