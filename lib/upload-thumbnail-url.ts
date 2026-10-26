export const UPLOAD_THUMBNAIL_SIZE = 240;

/** Only the authenticated upload route can produce attachment previews. */
export function uploadThumbnailUrl(src: string): string | undefined {
  if (!src.startsWith("/uploads/")) return undefined;
  const url = new URL(src, "http://upload.local");
  if (!url.pathname.startsWith("/uploads/")) return undefined;
  url.searchParams.delete("download");
  url.searchParams.set("preview", String(UPLOAD_THUMBNAIL_SIZE));
  return `${url.pathname}?${url.searchParams.toString()}`;
}
