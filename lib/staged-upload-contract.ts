export type StagedUploadPurpose = "invoice" | "item-photo" | "screenshot";

export function isStagedUploadPurpose(value: string): value is StagedUploadPurpose {
  return value === "invoice" || value === "item-photo" || value === "screenshot";
}

export function parseStagedUploadIds(value: FormDataEntryValue | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(String(value));
    if (!Array.isArray(parsed)) throw new Error();
    const ids = parsed.filter((item): item is string => typeof item === "string" && item.length > 0);
    if (ids.length !== parsed.length || ids.length > 20) throw new Error();
    return [...new Set(ids)];
  } catch {
    throw new Error("临时上传文件参数无效");
  }
}

export function parseStagedPhotoIds(value: FormDataEntryValue | null): Record<string, string[]> {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(String(value));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    const result: Record<string, string[]> = {};
    for (const [key, ids] of Object.entries(parsed)) {
      if (!Array.isArray(ids) || ids.length > 9 || ids.some((id) => typeof id !== "string" || !id)) {
        throw new Error();
      }
      result[key] = [...new Set(ids)];
    }
    return result;
  } catch {
    throw new Error("实物照片临时上传参数无效");
  }
}
