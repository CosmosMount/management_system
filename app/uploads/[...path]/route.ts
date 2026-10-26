import { serveUploadFile } from "@/lib/serve-upload";
import { logger } from "@/lib/logger";
import { UPLOAD_THUMBNAIL_SIZE } from "@/lib/upload-thumbnail-url";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

export async function GET(request: Request, context: RouteContext) {
  let pathSegmentCount = 0;
  try {
    const { path: segments } = await context.params;
    pathSegmentCount = segments.length;
    const query = new URL(request.url).searchParams;
    const download = query.get("download") === "1";
    const previews = query.getAll("preview");
    if (previews.length > 0 && (previews.length !== 1 || previews[0] !== String(UPLOAD_THUMBNAIL_SIZE) || download)) {
      return new Response("图片预览参数无效", {
        status: 400,
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      });
    }
    return await serveUploadFile(segments, { download, preview: previews.length === 1 });
  } catch (err) {
    logger.error("uploads.serve.failed", {
      module: "uploads",
      action: "serveUploadFile",
      pathSegmentCount,
      error: err,
    });
    return new Response("读取附件失败，请稍后重试", {
      status: 500,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  }
}
