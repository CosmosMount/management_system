"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { AttachmentFileLink } from "@/components/attachment-file-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldError } from "@/components/ui/field-error";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { expandPhotoRowSelection, parsePhotoRowNumbers } from "@/lib/purchase-line-photos";

type PhotoRow = { id: string; name: string; photoSourceId?: string; photoPaths: string[] };

export function PurchasePhotoRowsDialog({ rows, sourceId, onClose, onConfirm }: {
  rows: PhotoRow[];
  sourceId: string;
  onClose: () => void;
  onConfirm: (ids: string[]) => void;
}) {
  const [selected, setSelected] = useState(() => rows.filter((row) => row.id === sourceId || row.photoSourceId === sourceId).map((row) => row.id));
  const [range, setRange] = useState("");
  const [error, setError] = useState("");
  const sourceIndex = rows.findIndex((row) => row.id === sourceId);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  useEffect(() => {
    const input = document.getElementById(`purchase-line-${sourceId}-photo`) as HTMLInputElement | null;
    const readers = Array.from(input?.files ?? []).map((file, index) => {
      const reader = new FileReader();
      reader.onload = () => setPreviewUrls((previous) => {
        const next = [...previous];
        next[index] = String(reader.result);
        return next;
      });
      reader.readAsDataURL(file);
      return reader;
    });
    return () => { for (const reader of readers) { reader.onload = null; reader.abort(); } };
  }, [sourceId]);

  function toggle(row: PhotoRow, checked: boolean) {
    if (checked) {
      setSelected(expandPhotoRowSelection(rows, sourceId, [...selected, row.id]));
    } else {
      const groupId = row.photoSourceId ?? row.id;
      setSelected(selected.filter((id) => {
        if (groupId === sourceId) return id !== row.id;
        const candidate = rows.find((item) => item.id === id)!;
        return (candidate.photoSourceId ?? candidate.id) !== groupId;
      }));
    }
  }

  function addRange() {
    try {
      const ids = parsePhotoRowNumbers(range, rows.length).map((number) => rows[number - 1].id);
      setSelected(expandPhotoRowSelection(rows, sourceId, [...selected, ...ids]));
      setError("");
      setRange("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "行号无效");
      document.getElementById("photo-row-range")?.focus();
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>选择照片对应行号</DialogTitle>
          <DialogDescription>使用第 {sourceIndex + 1} 行的全部照片。勾选对应明细，清单中每张照片只展示一次；选择其他照片组会一并加入整组。</DialogDescription>
        </DialogHeader>
        {previewUrls.length > 0 ? (
          <div className="grid max-h-52 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
            {previewUrls.map((url, index) => (
              <Image key={index} src={url} alt={`将共用的实物照片 ${index + 1}`} width={160} height={100} unoptimized className="max-h-24 w-auto max-w-full rounded-lg border object-contain" />
            ))}
          </div>
        ) : rows[sourceIndex]?.photoPaths.length > 0 ? (
          <div className="grid max-h-52 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
            {rows[sourceIndex].photoPaths.map((filePath) => (
              <AttachmentFileLink key={filePath} filePath={filePath} previewClassName="max-h-24 rounded-lg border object-contain" />
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">尚未选择照片，应用后请在第 {sourceIndex + 1} 行上传。</p>
        )}
        <div className="space-y-2">
          <Label htmlFor="photo-row-range">按行号批量选择</Label>
          <div className="flex gap-2">
            <Input id="photo-row-range" className="min-w-0" placeholder="例如 2-10,15" value={range}
              aria-invalid={Boolean(error)} aria-describedby={error ? "photo-row-range-error" : undefined}
              onChange={(event) => { setRange(event.target.value); setError(""); }}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addRange(); } }} />
            <Button type="button" variant="outline" onClick={addRange}>选中行号</Button>
          </div>
          <FieldError id="photo-row-range-error" messages={error} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>已选 {selected.length} 行</span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setSelected(rows.map((row) => row.id))}>全选</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setSelected([sourceId])}>仅保留本行</Button>
          </div>
        </div>
        <div className="grid max-h-[40dvh] min-w-0 gap-2 overflow-y-auto sm:grid-cols-2">
          {rows.map((row, index) => (
            <label key={row.id} className={`flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm ${selected.includes(row.id) ? "border-primary bg-primary-soft" : "border-border bg-card"}`}>
              <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={selected.includes(row.id)}
                disabled={row.id === sourceId} aria-label={`第 ${index + 1} 行`} onChange={(event) => toggle(row, event.target.checked)} />
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                <span className="font-medium">第 {index + 1} 行{row.id === sourceId ? "（照片来源）" : ""}</span>
                <span className="mt-1 block text-xs text-muted-foreground">{row.name || "未命名物品"}</span>
              </span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>取消</Button>
          <Button type="button" disabled={Boolean(range.trim())} onClick={() => onConfirm(selected)}>应用到 {selected.length} 行</Button>
        </DialogFooter>
        {range.trim() && <p className="text-xs text-muted-foreground">请先点击“选中行号”，或清空输入后再应用。</p>}
      </DialogContent>
    </Dialog>
  );
}
