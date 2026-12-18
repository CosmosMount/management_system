"use client";

import { usePurchaseLineCalculation } from "@/components/use-purchase-line-calculation";
import type { PurchaseAmountField } from "@/lib/purchase-line-calculation";
import type { Dispatch, SetStateAction } from "react";
import {
  Controller,
  type FieldArrayWithId,
  type UseFormReturn,
} from "react-hook-form";
import { FileSpreadsheet, Plus, Trash2, X } from "lucide-react";
import { FilePreviewImage } from "@/components/file-preview-image";
import { ProcessingVendorSelect } from "@/components/processing-vendor-select";
import {
  defaultPurchaseItem,
  removeIndexedEntry,
  type ApplyFormValues,
  type ItemImageErrors,
  type ItemImageFiles,
} from "@/components/procurement/apply-form-contract";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { useProcessingVendors } from "@/components/use-processing-vendors";
import {
  formatPurchaseItemKind,
  itemKindNeedsImage,
  itemKindNeedsLink,
  purchaseItemKindLabels,
  type PurchaseItemKind,
} from "@/lib/purchase-item-kind";
import {
  IMAGE_UPLOAD_ACCEPT,
  ITEM_REFERENCE_IMAGE_TOTAL_SIZE_LABEL,
  MAX_ITEM_REFERENCE_IMAGE_COUNT,
  MAX_ITEM_REFERENCE_IMAGE_TOTAL_SIZE,
} from "@/lib/upload-accept";

export function ApplyFormItems({
  form,
  fields,
  items,
  append,
  remove,
  itemImageFiles,
  setItemImageFiles,
  itemImageErrors,
  setItemImageErrors,
  processingVendors,
  onItemKindChange,
  onOpenImport,
}: {
  form: UseFormReturn<ApplyFormValues>;
  fields: FieldArrayWithId<ApplyFormValues, "items", "id">[];
  items: ApplyFormValues["items"];
  append: (item: ApplyFormValues["items"][number]) => void;
  remove: (index: number) => void;
  itemImageFiles: ItemImageFiles;
  setItemImageFiles: Dispatch<SetStateAction<ItemImageFiles>>;
  itemImageErrors: ItemImageErrors;
  setItemImageErrors: Dispatch<SetStateAction<ItemImageErrors>>;
  processingVendors: ReturnType<typeof useProcessingVendors>;
  onItemKindChange: (index: number, kind: PurchaseItemKind) => void;
  onOpenImport: () => void;
}) {
  const amounts = usePurchaseLineCalculation();
  function changeAmount(index: number, field: PurchaseAmountField, value: number) {
    const item = form.getValues(`items.${index}`);
    const next = amounts.change(fields[index].id, item.quantity, item.lineTotal, field, value);
    form.setValue(`items.${index}.quantity`, next.quantity, { shouldDirty: true, shouldValidate: true });
    form.setValue(`items.${index}.lineTotal`, next.lineTotal, { shouldDirty: true, shouldValidate: true });
  }
  const totalPrice = items.reduce(
    (sum, item) => sum + (Number(item.lineTotal) || 0),
    0,
  );

  return (
    <Card>
      <CardHeader className="flex flex-col items-start gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <CardTitle>采购明细</CardTitle>
          <CardDescription>
            元器件与标准件填写采购链接；加工费须选择加工商并上传图片
          </CardDescription>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onOpenImport}>
            <FileSpreadsheet className="mr-1 h-4 w-4" />
            从 Excel 导入
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => append(defaultPurchaseItem)}
          >
            <Plus className="mr-1 h-4 w-4" />
            添加条目
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {fields.map((field, index) => {
          const itemPrefix = `purchase-item-${index}`;
          const itemKind = items[index]?.itemKind ?? "COMPONENT";
          const existingImages = items[index]?.referenceImagePaths ?? [];
          const previewFiles = itemImageFiles[index] ?? [];
          const hasPreview = existingImages.length + previewFiles.length > 0;
          const itemErrors = form.formState.errors.items?.[index];

          return (
            <div
              key={field.id}
              className={`grid grid-cols-2 gap-3 rounded-lg border p-4 sm:grid-cols-6 ${
                itemKindNeedsImage(itemKind) && !hasPreview
                  ? "border-warning/60 bg-warning-soft/50"
                  : "border-border/60 bg-muted/30"
              }`}
            >
              <div className="col-span-2 space-y-2 sm:col-span-2">
                <Label htmlFor={`${itemPrefix}-name`}>物品名称</Label>
                <Input
                  id={`${itemPrefix}-name`}
                  aria-invalid={Boolean(itemErrors?.name)}
                  aria-describedby={itemErrors?.name ? `${itemPrefix}-name-error` : undefined}
                  {...form.register(`items.${index}.name`)}
                />
                {itemErrors?.name && (
                  <p id={`${itemPrefix}-name-error`} className="text-sm text-destructive" role="alert">
                    {itemErrors.name.message}
                  </p>
                )}
              </div>
              <div className="col-span-2 space-y-2 sm:col-span-2">
                <Label htmlFor={`${itemPrefix}-spec`}>规格</Label>
                <Input
                  id={`${itemPrefix}-spec`}
                  aria-invalid={Boolean(itemErrors?.spec)}
                  aria-describedby={itemErrors?.spec ? `${itemPrefix}-spec-error` : undefined}
                  {...form.register(`items.${index}.spec`)}
                />
                {itemErrors?.spec && (
                  <p id={`${itemPrefix}-spec-error`} className="text-sm text-destructive" role="alert">
                    {itemErrors.spec.message}
                  </p>
                )}
              </div>
              <div className="col-span-2 space-y-2 sm:col-span-2">
                <Label htmlFor={`${itemPrefix}-kind`}>物品种类</Label>
                <Controller
                  control={form.control}
                  name={`items.${index}.itemKind`}
                  render={({ field: kindField }) => (
                    <Select
                      value={kindField.value}
                      onValueChange={(value) =>
                        onItemKindChange(index, value as PurchaseItemKind)
                      }
                    >
                      <SelectTrigger
                        ref={kindField.ref}
                        id={`${itemPrefix}-kind`}
                        className="w-full"
                        aria-invalid={Boolean(itemErrors?.itemKind)}
                        aria-describedby={itemErrors?.itemKind ? `${itemPrefix}-kind-error` : undefined}
                      >
                        <SelectValue placeholder="请选择种类">
                          {(value) =>
                            value ? formatPurchaseItemKind(value as PurchaseItemKind) : null
                          }
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {(
                          Object.entries(purchaseItemKindLabels) as [
                            PurchaseItemKind,
                            string,
                          ][]
                        ).map(([value, label]) => (
                          <SelectItem key={value} value={value}>{label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                {itemErrors?.itemKind && (
                  <p id={`${itemPrefix}-kind-error`} className="text-sm text-destructive" role="alert">
                    {itemErrors.itemKind.message}
                  </p>
                )}
              </div>

              {itemKindNeedsLink(itemKind) ? (
                <div className="col-span-2 space-y-2 sm:col-span-6">
                  <Label htmlFor={`${itemPrefix}-link`}>采购链接</Label>
                  <Input
                    id={`${itemPrefix}-link`}
                    placeholder="https://"
                    aria-invalid={Boolean(itemErrors?.purchaseLink)}
                    aria-describedby={itemErrors?.purchaseLink ? `${itemPrefix}-link-error` : undefined}
                    {...form.register(`items.${index}.purchaseLink`)}
                  />
                  {itemErrors?.purchaseLink && (
                    <p id={`${itemPrefix}-link-error`} className="text-sm text-destructive" role="alert">
                      {itemErrors.purchaseLink.message}
                    </p>
                  )}
                </div>
              ) : null}

              {itemKind === "PROCESSING_FEE" ? (
                <div className="col-span-2 space-y-2 sm:col-span-6">
                  <Label htmlFor={`${itemPrefix}-vendor`}>加工商</Label>
                  <Controller
                    control={form.control}
                    name={`items.${index}.processingVendor`}
                    render={({ field: vendorField }) => (
                      <ProcessingVendorSelect
                        id={`${itemPrefix}-vendor`}
                        triggerRef={vendorField.ref}
                        value={vendorField.value ?? ""}
                        onChange={vendorField.onChange}
                        error={itemErrors?.processingVendor?.message}
                        vendors={processingVendors.vendors}
                        loading={processingVendors.loading}
                        onAddVendor={processingVendors.addVendor}
                      />
                    )}
                  />
                </div>
              ) : null}

              {itemKindNeedsImage(itemKind) ? (
                <div className="col-span-2 space-y-2 sm:col-span-6">
                  <Label htmlFor={`${itemPrefix}-image`}>
                    参考图片（最多 {MAX_ITEM_REFERENCE_IMAGE_COUNT} 张）
                  </Label>
                  <Input
                    id={`${itemPrefix}-image`}
                    type="file"
                    accept={IMAGE_UPLOAD_ACCEPT}
                    multiple
                    aria-invalid={Boolean(itemImageErrors[index])}
                    aria-describedby={`${itemPrefix}-image-help${
                      itemImageErrors[index] ? ` ${itemPrefix}-image-error` : ""
                    }`}
                    onChange={(event) => {
                      const selectedFiles = Array.from(event.target.files ?? []);
                      event.target.value = "";
                      if (selectedFiles.length === 0) return;
                      const nextFiles = [...previewFiles, ...selectedFiles];
                      if (
                        existingImages.length + nextFiles.length >
                        MAX_ITEM_REFERENCE_IMAGE_COUNT
                      ) {
                        setItemImageErrors((current) => ({
                          ...current,
                          [index]: `参考图片最多 ${MAX_ITEM_REFERENCE_IMAGE_COUNT} 张`,
                        }));
                        return;
                      }
                      const uploadSize = nextFiles.reduce(
                        (sum, file) => sum + file.size,
                        0,
                      );
                      if (uploadSize > MAX_ITEM_REFERENCE_IMAGE_TOTAL_SIZE) {
                        setItemImageErrors((current) => ({
                          ...current,
                          [index]: `本次新增图片总大小不能超过 ${ITEM_REFERENCE_IMAGE_TOTAL_SIZE_LABEL}`,
                        }));
                        return;
                      }
                      setItemImageFiles((previous) => ({
                        ...previous,
                        [index]: nextFiles,
                      }));
                      setItemImageErrors((current) => {
                        const next = { ...current };
                        delete next[index];
                        return next;
                      });
                    }}
                  />
                  <p
                    id={`${itemPrefix}-image-help`}
                    className="text-sm text-muted-foreground"
                  >
                    可一次选择多张，也可分批添加；本次新增图片合计不超过 {ITEM_REFERENCE_IMAGE_TOTAL_SIZE_LABEL}。
                  </p>
                  {itemImageErrors[index] && (
                    <p id={`${itemPrefix}-image-error`} className="text-sm text-destructive" role="alert">
                      {itemImageErrors[index]}
                    </p>
                  )}
                  {hasPreview && (
                    <div
                      className="mt-2 grid gap-3 sm:grid-cols-3"
                      aria-label={`已选择 ${existingImages.length + previewFiles.length} 张参考图片`}
                    >
                      {existingImages.map((imagePath, imageIndex) => (
                        <div key={imagePath} className="space-y-1 rounded-md border p-2">
                          <FilePreviewImage
                            fallbackSrc={imagePath}
                            alt={`参考图片 ${imageIndex + 1}`}
                            className="h-28 w-full rounded object-contain"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="w-full"
                            aria-label={`移除参考图片 ${imageIndex + 1}`}
                            onClick={() => {
                              const retained = existingImages.filter(
                                (_, currentIndex) => currentIndex !== imageIndex,
                              );
                              form.setValue(
                                `items.${index}.referenceImagePaths`,
                                retained,
                                { shouldDirty: true },
                              );
                            }}
                          >
                            <X className="mr-1 h-4 w-4" />
                            移除
                          </Button>
                        </div>
                      ))}
                      {previewFiles.map((file, fileIndex) => {
                        const imageNumber = existingImages.length + fileIndex + 1;
                        return (
                          <div
                            key={`${file.name}-${file.lastModified}-${fileIndex}`}
                            className="space-y-1 rounded-md border p-2"
                          >
                            <FilePreviewImage
                              file={file}
                              alt={`参考图片 ${imageNumber}`}
                              className="h-28 w-full rounded object-contain"
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="w-full"
                              aria-label={`移除参考图片 ${imageNumber}`}
                              onClick={() => {
                                setItemImageFiles((previous) => {
                                  const nextFiles = (previous[index] ?? []).filter(
                                    (_, currentIndex) => currentIndex !== fileIndex,
                                  );
                                  const next = { ...previous };
                                  if (nextFiles.length > 0) next[index] = nextFiles;
                                  else delete next[index];
                                  return next;
                                });
                              }}
                            >
                              <X className="mr-1 h-4 w-4" />
                              移除
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}

              <div className="space-y-2">
                <Label htmlFor={`${itemPrefix}-unit-price`}>单价</Label>
                <Input id={`${itemPrefix}-unit-price`} type="number" min={0} step="any"
                  value={Number.isFinite(amounts.unitPrice(field.id, items[index]?.quantity, items[index]?.lineTotal)) ? amounts.unitPrice(field.id, items[index]?.quantity, items[index]?.lineTotal) : ""}
                  onChange={(event) => changeAmount(index, "unitPrice", event.target.valueAsNumber)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${itemPrefix}-quantity`}>数量</Label>
                <Input
                  id={`${itemPrefix}-quantity`}
                  type="number"
                  min={1}
                  aria-invalid={Boolean(itemErrors?.quantity)}
                  aria-describedby={itemErrors?.quantity ? `${itemPrefix}-quantity-error` : undefined}
                  {...form.register(`items.${index}.quantity`, { valueAsNumber: true })}
                  onChange={(event) => changeAmount(index, "quantity", event.target.valueAsNumber)}
                />
                {itemErrors?.quantity && (
                  <p id={`${itemPrefix}-quantity-error`} className="text-sm text-destructive" role="alert">
                    {itemErrors.quantity.message}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${itemPrefix}-line-total`}>行总价</Label>
                <Input
                  id={`${itemPrefix}-line-total`}
                  type="number"
                  min={0}
                  step="0.01"
                  aria-invalid={Boolean(itemErrors?.lineTotal)}
                  aria-describedby={itemErrors?.lineTotal ? `${itemPrefix}-line-total-error` : undefined}
                  {...form.register(`items.${index}.lineTotal`, { valueAsNumber: true })}
                  onChange={(event) => changeAmount(index, "lineTotal", event.target.valueAsNumber)}
                />
                {itemErrors?.lineTotal && (
                  <p id={`${itemPrefix}-line-total-error`} className="text-sm text-destructive" role="alert">
                    {itemErrors.lineTotal.message}
                  </p>
                )}
              </div>
              <p className="col-span-2 text-sm text-muted-foreground sm:col-span-6">填写任意两项自动计算第三项，以最近修改的两项为准；数量须为正整数。</p>
              <div className="col-span-2 flex items-end sm:col-span-6">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={fields.length <= 1}
                  onClick={() => {
                    remove(index);
                    setItemImageFiles((previous) => removeIndexedEntry(previous, index));
                    setItemImageErrors((current) => removeIndexedEntry(current, index));
                  }}
                >
                  <Trash2 className="mr-1 h-4 w-4" />
                  删除
                </Button>
              </div>
            </div>
          );
        })}
        {form.formState.errors.items?.message && (
          <p className="text-sm text-destructive">
            {form.formState.errors.items.message}
          </p>
        )}
        <p className="text-right text-lg font-medium">
          合计：¥{totalPrice.toFixed(2)}
        </p>
      </CardContent>
    </Card>
  );
}
