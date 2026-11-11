import { parseFilePaths } from "@/lib/order-attachments";

export const MAX_REIMBURSEMENT_PHOTO_COUNT = 9;

/** 优先使用多图集合，同时兼容历史单图记录。 */
export function resolvePurchaseLinePhotoPaths(item?: { photoPaths?: string | null; photoPath?: string | null }): string[] {
  const paths = parseFilePaths(item?.photoPaths);
  return paths.length > 0 ? [...new Set(paths)] : item?.photoPath ? [item.photoPath] : [];
}

type PhotoLine = { id: string; photoSourceId?: string };

export function formatPhotoRowNumbers(numbers: number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const ranges: string[] = [];
  for (let index = 0; index < sorted.length; index++) {
    const start = sorted[index];
    let end = start;
    while (sorted[index + 1] === end + 1) end = sorted[++index];
    ranges.push(start === end ? String(start) : `${start}-${end}`);
  }
  return ranges.join("、");
}

export function parsePhotoRowNumbers(value: string, rowCount: number): number[] {
  const selected = new Set<number>();
  const parts = value.trim().split(/[,，、\s]+/).filter(Boolean);
  if (!parts.length) throw new Error("请输入行号，例如 2-10,15");
  for (const part of parts) {
    const match = /^(\d+)(?:[-—~至](\d+))?$/.exec(part);
    const start = Number(match?.[1]);
    const end = Number(match?.[2] ?? match?.[1]);
    if (!match || start < 1 || end > rowCount || start > end) {
      throw new Error(`请填写 1 至 ${rowCount} 之间的行号或范围，例如 2-10,15`);
    }
    for (let number = start; number <= end; number++) selected.add(number);
  }
  return [...selected].sort((a, b) => a - b);
}

/** 选择其他照片组中的任意行时整组加入，避免来源被移走后留下悬空引用。 */
export function expandPhotoRowSelection(items: PhotoLine[], sourceId: string, selectedIds: string[]): string[] {
  const sources = resolvePurchaseLinePhotoSources(items);
  const selectedGroups = new Set(selectedIds.map((id) => sources.get(id)).filter((id) => id !== sourceId));
  const selected = new Set([sourceId, ...selectedIds]);
  return items.filter((item) => selected.has(item.id) || selectedGroups.has(sources.get(item.id))).map((item) => item.id);
}

/** 只解析本次保留的明细，客户端不能通过图片路径或其他订单的行 ID 复用附件。 */
export function resolvePurchaseLinePhotoSources(items: PhotoLine[]): Map<string, string> {
  const byId = new Map(items.map((item) => [item.id, item]));
  if (byId.size !== items.length) throw new Error("采购明细重复，请刷新后重试");
  const sources = new Map<string, string>();
  for (const item of items) {
    const visited = new Set<string>();
    let current = item;
    while (current.photoSourceId) {
      if (visited.has(current.id)) throw new Error("实物照片不能循环复用，请重新选择");
      visited.add(current.id);
      const source = byId.get(current.photoSourceId);
      if (!source) throw new Error("复用照片的来源明细不存在，请重新选择");
      current = source;
    }
    sources.set(item.id, current.id);
  }
  return sources;
}
