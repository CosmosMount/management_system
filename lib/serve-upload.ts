import { createReadStream } from "fs";
import { stat } from "fs/promises";
import path from "path";
import { Readable } from "stream";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { canViewFileAsset } from "@/lib/file-asset-permissions";
import { getUserRoles } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import {
  publicPathToStoragePath,
} from "@/lib/file-upload";
import { storagePathToAbsolute } from "@/lib/upload-paths";
import { uploadCacheControl } from "@/lib/upload-response-policy";
import { getUploadThumbnail, UploadThumbnailError } from "@/lib/upload-thumbnail";

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".tiff": "image/tiff",
  ".tif": "image/tiff",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export function resolveUploadPublicPath(segments: string[]): string | null {
  if (segments.length === 0) return null;
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    return null;
  }
  return `/uploads/${segments.join("/")}`;
}

function contentDisposition(filename: string, attachment: boolean): string {
  const encoded = encodeURIComponent(filename);
  const type = attachment ? "attachment" : "inline";
  return `${type}; filename="${encoded}"; filename*=UTF-8''${encoded}`;
}

function uploadError(message: string, status: number): NextResponse {
  return new NextResponse(message, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}

export async function serveUploadFile(
  segments: string[],
  options?: { download?: boolean; preview?: boolean },
): Promise<NextResponse> {
  const session = await auth();
  const userOpenId = session?.user?.openId;
  if (!userOpenId) {
    return uploadError("请先登录", 401);
  }

  const publicPath = resolveUploadPublicPath(segments);
  if (!publicPath) {
    return uploadError("附件路径无效", 400);
  }

  const asset = await prisma.fileAsset.findUnique({
    where: { publicPath },
  });
  if (!asset) {
    return uploadError("附件不存在或无权查看", 404);
  }

  const roles = await getUserRoles(userOpenId);
  if (!(await canViewFileAsset({ asset, userOpenId, roles }))) {
    return uploadError("附件不存在或无权查看", 404);
  }

  const storagePath =
    asset.storagePath || publicPathToStoragePath(asset.publicPath);
  if (!storagePath) {
    return uploadError("附件不存在或无权查看", 404);
  }
  const filePath = storagePathToAbsolute(storagePath);

  if (options?.preview) {
    try {
      const body = await getUploadThumbnail(filePath, `${asset.id}:${asset.writeGeneration ?? "legacy"}`);
      return new NextResponse(new Uint8Array(body), {
        headers: {
          "Content-Type": "image/webp",
          "Content-Length": String(body.byteLength),
          "Content-Disposition": contentDisposition(`${path.basename(filePath)}.webp`, false),
          "Cache-Control": uploadCacheControl(asset.kind, true),
          "Vary": "Cookie",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      if (!(error instanceof UploadThumbnailError)) throw error;
      const response = uploadError(error.message, error.status);
      if (error.status === 503) response.headers.set("Retry-After", "2");
      return response;
    }
  }

  let fileStat;
  try {
    fileStat = await stat(filePath);
  } catch {
    return uploadError("附件不存在或无权查看", 404);
  }

  if (!fileStat.isFile()) {
    return uploadError("附件不存在或无权查看", 404);
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = asset.mimeType || MIME_TYPES[ext] || "application/octet-stream";
  const filename = path.basename(filePath);
  const forceDownload =
    options?.download || ext === ".doc" || ext === ".docx" || ext === ".pdf";

  const body = Readable.toWeb(createReadStream(filePath));

  return new NextResponse(body as unknown as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(fileStat.size),
      "Content-Disposition": contentDisposition(filename, forceDownload),
      "Cache-Control": uploadCacheControl(asset.kind),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
