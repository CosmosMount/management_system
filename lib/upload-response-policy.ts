import type { FileAssetKind } from "@prisma/client";

export function uploadCacheControl(kind: FileAssetKind, preview = false): string {
  return preview || kind === "MATERIAL_RETURN_PHOTO" || kind === "ORDER_ATTACHMENT"
    ? "private, no-store, max-age=0"
    : "private, max-age=3600";
}
