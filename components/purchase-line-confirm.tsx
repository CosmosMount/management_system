"use client";

import { usePurchaseLineCalculation } from "@/components/use-purchase-line-calculation";
import type { PurchaseAmountField } from "@/lib/purchase-line-calculation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PurchasePhotoRowsDialog } from "@/components/purchase-photo-rows-dialog";
import { IMAGE_UPLOAD_ACCEPT } from "@/lib/upload-accept";
import { AttachmentFileLink } from "@/components/attachment-file-link";
import { MAX_REIMBURSEMENT_LIST_ROWS } from "@/lib/constants";
import { formatPhotoRowNumbers, MAX_REIMBURSEMENT_PHOTO_COUNT, resolvePurchaseLinePhotoPaths } from "@/lib/purchase-line-photos";
import styles from "@/components/procurement/procurement-responsive.module.css";

export type PurchaseLineItem = {
  id: string;
  name: string;
  spec: string;
  quantity: number;
  unitPrice: number;
  photoPath?: string | null;
  photoPaths?: string;
};

export type ConfirmedLineItem = {
  id: string;
  name: string;
  spec: string;
  quantity: number;
  lineTotal: number;
  photoSourceId?: string;
};

type EditableLine = {
  id: string;
  name: string;
  spec: string;
  quantity: number;
  lineTotal: number;
  photoPaths: string[];
  photoSourceId?: string;
  isNew?: boolean;
};

type Props = {
  items: PurchaseLineItem[];
  editable?: boolean;
  showPhotoUpload?: boolean;
  /** 允许增删整行（上传/修改凭证） */
  allowRowEdit?: boolean;
  onChange?: (items: ConfirmedLineItem[]) => void;
  onPhotoFilesChange?: (itemId: string, files: File[]) => void;
  errors?: Record<string, Partial<Record<"name" | "spec" | "quantity" | "photo", string>>>;
  onFieldChange?: (itemId: string, field: "name" | "spec" | "quantity" | "photo") => void;
};

export function isNewPurchaseLineId(id: string): boolean {
  return id.startsWith("new_");
}

function createClientLineId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `new_${crypto.randomUUID()}`;
  }
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.getRandomValues === "function"
  ) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return `new_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
  }
  return `new_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function createNewLine(): EditableLine {
  return {
    id: createClientLineId(),
    name: "",
    spec: "",
    quantity: 1,
    lineTotal: 0,
    photoPaths: [],
    isNew: true,
  };
}

function toEditableLines(items: PurchaseLineItem[]): EditableLine[] {
  const firstByPhoto = new Map<string, string>();
  return items.map((item) => {
    const photoPaths = resolvePurchaseLinePhotoPaths(item);
    const photoKey = JSON.stringify(photoPaths);
    const photoSourceId = photoPaths.length ? firstByPhoto.get(photoKey) : undefined;
    if (photoPaths.length && !photoSourceId) firstByPhoto.set(photoKey, item.id);
    return {
      id: item.id,
      name: item.name,
      spec: item.spec,
      quantity: item.quantity,
      lineTotal: Math.round(item.quantity * item.unitPrice * 100) / 100,
      photoPaths,
      photoSourceId,
      isNew: false,
    };
  });
}

function toConfirmed(lines: EditableLine[]): ConfirmedLineItem[] {
  return lines.map((line) => ({
    id: line.id,
    name: line.name,
    spec: line.spec,
    quantity: line.quantity,
    lineTotal: line.lineTotal,
    photoSourceId: line.photoSourceId,
  }));
}

export function PurchaseLineConfirm({
  items,
  editable = false,
  showPhotoUpload = false,
  allowRowEdit = false,
  onChange,
  onPhotoFilesChange,
  errors = {},
  onFieldChange,
}: Props) {
  const amounts = usePurchaseLineCalculation();
  const [lines, setLines] = useState<EditableLine[]>(() =>
    toEditableLines(items),
  );
  const [photoSelectionSource, setPhotoSelectionSource] = useState<string | null>(null);
  const onChangeRef = useRef(onChange);
  const itemsRevision = JSON.stringify(
    items.map(({ id, name, spec, quantity, unitPrice, photoPath, photoPaths }) => [
      id,
      name,
      spec,
      quantity,
      unitPrice,
      photoPath ?? null,
      photoPaths ?? null,
    ]),
  );
  const [previousItemsRevision, setPreviousItemsRevision] =
    useState(itemsRevision);
  if (itemsRevision !== previousItemsRevision) {
    setPreviousItemsRevision(itemsRevision);
    setLines(toEditableLines(items));
  }

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onChangeRef.current?.(toConfirmed(lines));
  }, [lines]);

  const rows = useMemo(
    () =>
      lines.map((line) => ({
        ...line,
        unitPrice:
          line.quantity > 0
            ? Math.round((line.lineTotal / line.quantity) * 100) / 100
            : 0,
      })),
    [lines],
  );

  const grandTotal = rows.reduce((sum, row) => sum + row.lineTotal, 0);
  const canAdd =
    allowRowEdit && editable && lines.length < MAX_REIMBURSEMENT_LIST_ROWS;
  const canRemove = allowRowEdit && editable && lines.length > 1;

  function patchLine(id: string, patch: Partial<EditableLine>) {
    setLines((prev) =>
      prev.map((line) => (line.id === id ? { ...line, ...patch } : line)),
    );
    const field = Object.keys(patch)[0];
    if (field === "name" || field === "spec" || field === "quantity") {
      onFieldChange?.(id, field);
    }
  }

  function changeAmount(row: EditableLine, field: PurchaseAmountField, value: number) {
    const next = amounts.change(row.id, row.quantity, row.lineTotal, field, value);
    patchLine(row.id, { quantity: next.quantity, lineTotal: next.lineTotal });
  }

  function addLine() {
    if (!canAdd) return;
    setLines((prev) => [...prev, createNewLine()]);
  }

  function removeLine(id: string) {
    if (!canRemove) return;
    setLines((prev) => prev.filter((line) => line.id !== id).map((line) =>
      line.photoSourceId === id ? { ...line, photoSourceId: undefined } : line,
    ));
  }

  function applyPhotoRows(sourceId: string, selectedIds: string[]) {
    const selected = new Set(selectedIds);
    setLines((prev) => prev.map((line) => {
      if (line.id === sourceId) return { ...line, photoSourceId: undefined };
      if (selected.has(line.id)) return { ...line, photoSourceId: sourceId };
      if (line.photoSourceId === sourceId) return { ...line, photoSourceId: undefined };
      return line;
    }));
    for (const id of selectedIds) onFieldChange?.(id, "photo");
    setPhotoSelectionSource(null);
  }

  return (
    <div className={`${styles.lineContainer} min-w-0 max-w-full space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label>{editable ? "采购明细" : "采购明细价格确认"}</Label>
        {allowRowEdit && editable ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canAdd}
            onClick={addLine}
          >
            <Plus className="mr-1 h-4 w-4" />
            添加一行
          </Button>
        ) : null}
      </div>
      <div
        role="region"
        aria-label="采购明细编辑区，宽表可横向滚动"
        tabIndex={0}
        className="max-w-full overflow-x-auto rounded-lg border focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Table fitContent={showPhotoUpload} className={styles.cards} aria-label="采购明细价格确认" role="table">
          <TableHeader>
            <TableRow>
              <TableHead>物品</TableHead>
              <TableHead>规格</TableHead>
              <TableHead className="text-right">单价</TableHead>
              <TableHead className="text-right">数量</TableHead>
              <TableHead className="text-right">行总价</TableHead>
              {showPhotoUpload && <TableHead>实物照片（可多行共用）</TableHead>}
              {allowRowEdit && editable ? <TableHead className="w-12" /> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, rowIndex) => (
              <TableRow key={row.id}>
                <TableCell data-wide data-label="物品">
                  {editable ? (
                    <div>
                      {showPhotoUpload && <p className="mb-1 text-xs text-muted-foreground">第 {rowIndex + 1} 行</p>}
                      <Input
                        className="h-8 min-w-[8rem]"
                        id={`purchase-line-${row.id}-name`}
                        aria-label="物品名称"
                        value={row.name}
                        placeholder="物品名称"
                        aria-invalid={Boolean(errors[row.id]?.name)}
                        aria-describedby={errors[row.id]?.name ? `purchase-line-${row.id}-name-error` : undefined}
                        onChange={(e) =>
                          patchLine(row.id, { name: e.target.value })
                        }
                      />
                      <FieldError id={`purchase-line-${row.id}-name-error`} messages={errors[row.id]?.name} className="mt-1" />
                    </div>
                  ) : (
                    row.name
                  )}
                </TableCell>
                <TableCell data-wide data-label="规格" className="text-muted-foreground">
                  {editable ? (
                    <div>
                      <Input
                        className="h-8 min-w-[6rem]"
                        id={`purchase-line-${row.id}-spec`}
                        aria-label="规格"
                        value={row.spec}
                        placeholder="规格"
                        aria-invalid={Boolean(errors[row.id]?.spec)}
                        aria-describedby={errors[row.id]?.spec ? `purchase-line-${row.id}-spec-error` : undefined}
                        onChange={(e) =>
                          patchLine(row.id, { spec: e.target.value })
                        }
                      />
                      <FieldError id={`purchase-line-${row.id}-spec-error`} messages={errors[row.id]?.spec} className="mt-1" />
                    </div>
                  ) : (
                    row.spec
                  )}
                </TableCell>
                <TableCell data-label="单价" className="text-right text-muted-foreground">
                  {editable ? <Input type="number" min={0} step="any" aria-label="单价"
                    className="ml-auto h-8 w-28 text-right"
                    value={Number.isFinite(amounts.unitPrice(row.id, row.quantity, row.lineTotal)) ? amounts.unitPrice(row.id, row.quantity, row.lineTotal) : ""}
                    onChange={(event) => changeAmount(row, "unitPrice", event.target.valueAsNumber)} /> : `¥${row.unitPrice.toFixed(2)}`}
                </TableCell>
                <TableCell data-label="数量" className="text-right">
                  {editable ? (
                    <div>
                      <Input
                        type="number"
                        min={1}
                        step={1}
                        className="ml-auto h-8 w-20 text-right"
                        id={`purchase-line-${row.id}-quantity`}
                        aria-label="数量"
                        value={Number.isFinite(row.quantity) ? row.quantity : ""}
                        aria-invalid={Boolean(errors[row.id]?.quantity)}
                        aria-describedby={errors[row.id]?.quantity ? `purchase-line-${row.id}-quantity-error` : undefined}
                        onChange={(event) => changeAmount(row, "quantity", event.target.valueAsNumber)}
                      />
                      <FieldError id={`purchase-line-${row.id}-quantity-error`} messages={errors[row.id]?.quantity} className="mt-1 text-left" />
                    </div>
                  ) : (
                    row.quantity
                  )}
                </TableCell>
                <TableCell data-label="行总价" className="text-right">
                  {editable ? (
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      className="ml-auto h-8 w-28 text-right"
                      aria-label="行总价"
                      value={Number.isFinite(row.lineTotal) ? row.lineTotal : ""}
                      onChange={(event) => changeAmount(row, "lineTotal", event.target.valueAsNumber)}
                    />
                  ) : (
                    `¥${row.lineTotal.toFixed(2)}`
                  )}
                </TableCell>
                {showPhotoUpload && (
                  <TableCell data-wide data-label="实物照片（可多行共用）">
                    <div className="min-w-0 space-y-2">
                      {row.photoSourceId ? (
                        <div className="space-y-2 rounded-lg border border-primary/20 bg-primary-soft p-2">
                          <p className="text-sm">与第 {rows.findIndex((line) => line.id === row.photoSourceId) + 1} 行共用照片</p>
                          <div className="flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant="outline" onClick={() => setPhotoSelectionSource(row.photoSourceId!)}>调整共用行</Button>
                            <Button type="button" size="sm" variant="outline" onClick={() => {
                              patchLine(row.id, { photoSourceId: undefined });
                              onFieldChange?.(row.id, "photo");
                            }}>单独使用照片</Button>
                          </div>
                        </div>
                      ) : row.photoPaths.length > 0 ? (
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">
                            当前 {row.photoPaths.length} 张照片（可多选，选择新文件将替换整组）
                          </p>
                          <div className="grid max-w-72 grid-cols-2 gap-2">
                            {row.photoPaths.map((filePath) => (
                              <AttachmentFileLink key={filePath} filePath={filePath} previewClassName="max-h-24 rounded-lg border object-contain" />
                            ))}
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          尚未上传，可选择 1～{MAX_REIMBURSEMENT_PHOTO_COUNT} 张实物照片
                        </p>
                      )}
                      <Input
                        id={`purchase-line-${row.id}-photo`}
                        name={`photo-${row.id}`}
                        type="file"
                        multiple
                        accept={IMAGE_UPLOAD_ACCEPT}
                        className={`h-8 w-auto min-w-[14rem] ${row.photoSourceId ? "hidden" : ""}`}
                        disabled={Boolean(row.photoSourceId)}
                        required={row.photoPaths.length === 0 && !row.photoSourceId}
                        aria-invalid={Boolean(errors[row.id]?.photo)}
                        aria-describedby={errors[row.id]?.photo ? `purchase-line-${row.id}-photo-error` : undefined}
                        aria-label={
                          row.photoPaths.length > 0
                            ? `更换「${row.name || "新物品"}」实物照片`
                            : `上传「${row.name || "新物品"}」实物照片`
                        }
                        onChange={(event) => {
                          onFieldChange?.(row.id, "photo");
                          onPhotoFilesChange?.(row.id, Array.from(event.target.files ?? []));
                        }}
                      />
                      {!row.photoSourceId && (
                        <div className="max-w-72 space-y-1">
                          <Button type="button" variant="outline" size="sm" aria-label={`选择第 ${rowIndex + 1} 行照片的对应行号`} onClick={() => setPhotoSelectionSource(row.id)}>
                            选择对应行号
                          </Button>
                          {rows.some((line) => line.photoSourceId === row.id) && (
                            <p className="whitespace-normal break-words text-xs text-muted-foreground">
                              此组照片用于第 {formatPhotoRowNumbers(rows.flatMap((line, index) => line.id === row.id || line.photoSourceId === row.id ? [index + 1] : []))} 行
                            </p>
                          )}
                        </div>
                      )}
                      <FieldError id={`purchase-line-${row.id}-photo-error`} messages={errors[row.id]?.photo} className="mt-1" />
                    </div>
                  </TableCell>
                )}
                {allowRowEdit && editable ? (
                  <TableCell data-wide>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={!canRemove}
                      onClick={() => removeLine(row.id)}
                      aria-label={`删除「${row.name || "该行"}」`}
                    >
                      <Trash2 className="h-4 w-4 text-muted-foreground" />
                    </Button>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {photoSelectionSource && (
        <PurchasePhotoRowsDialog
          key={photoSelectionSource}
          rows={rows}
          sourceId={photoSelectionSource}
          onClose={() => setPhotoSelectionSource(null)}
          onConfirm={(ids) => applyPhotoRows(photoSelectionSource, ids)}
        />
      )}
      <p className="text-right text-sm font-medium">
        合计：¥{grandTotal.toFixed(2)}
      </p>
    </div>
  );
}

export function getConfirmedTotal(items: ConfirmedLineItem[]): number {
  return items.reduce((sum, item) => sum + item.lineTotal, 0);
}
