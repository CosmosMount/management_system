import { randomUUID } from "node:crypto";
import { readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { FileAsset } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  extensionForMime,
  assertDetectedMimeAllowed,
} from "@/lib/upload-mime";
import {
  nextProcurementFileName,
  type ProcurementFileType,
} from "@/lib/procurement-file-names";
import { uploadTypeSets } from "@/lib/file-upload";
import { writeAssetFile } from "@/lib/upload-asset-writer";
import { storagePathToAbsolute } from "@/lib/upload-paths";
import type { StagedUploadPurpose } from "@/lib/staged-upload-contract";

export {
  isStagedUploadPurpose,
  parseStagedPhotoIds,
  parseStagedUploadIds,
} from "@/lib/staged-upload-contract";
export type { StagedUploadPurpose } from "@/lib/staged-upload-contract";

export const STAGED_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
export const STAGED_UPLOAD_MAX_SIZE = 20 * 1024 * 1024;
export const STAGED_UPLOAD_PUBLIC_PREFIX = "/uploads/.staging/";

const PURPOSE_FILE_TYPES: Record<StagedUploadPurpose, ProcurementFileType> = {
  invoice: "invoice",
  "item-photo": "item-photo",
  screenshot: "screenshot",
};

export function stagedUploadAllowedTypes(purpose: StagedUploadPurpose): Set<string> {
  return uploadTypeSets[purpose === "invoice" ? "invoice" : purpose === "item-photo" ? "itemPhoto" : "screenshot"];
}

function stagedStoragePath(id: string): string {
  return `.staging/${id}`;
}

function stagedPublicPath(id: string): string {
  return `${STAGED_UPLOAD_PUBLIC_PREFIX}${id}`;
}

export async function registerStagedUpload({
  id,
  ownerOpenId,
  orderId,
  purpose,
  clientUploadId,
  mimeType,
  size,
}: {
  id: string;
  ownerOpenId: string;
  orderId: string;
  purpose: StagedUploadPurpose;
  clientUploadId: string;
  mimeType: string;
  size: number;
}): Promise<{ id: string; size: number; mimeType: string }> {
  const existing = await prisma.fileAsset.findFirst({
    where: {
      kind: "TEMP_UPLOAD",
      ownerOpenId,
      orderId,
      stagingClientId: clientUploadId,
      cleanupRequestedAt: null,
      stagingExpiresAt: { gt: new Date() },
    },
    select: { publicPath: true, size: true, mimeType: true },
  });
  if (existing) {
    return {
      id: existing.publicPath.slice(STAGED_UPLOAD_PUBLIC_PREFIX.length),
      size: existing.size,
      mimeType: existing.mimeType,
    };
  }

  const storagePath = stagedStoragePath(id);
  const publicPath = stagedPublicPath(id);
  const fullPath = storagePathToAbsolute(storagePath);
  const expiresAt = new Date(Date.now() + STAGED_UPLOAD_TTL_MS);
  try {
    await prisma.fileAsset.create({
      data: {
        publicPath,
        storagePath,
        kind: "TEMP_UPLOAD",
        mimeType,
        size,
        orderId,
        ownerOpenId,
        stagingPurpose: purpose,
        stagingClientId: clientUploadId,
        stagingExpiresAt: expiresAt,
        writeGeneration: randomUUID(),
      },
    });
    return { id, size, mimeType };
  } catch (error) {
    await rm(fullPath, { force: true });
    await prisma.fileAsset.deleteMany({ where: { publicPath } });
    throw error;
  }
}

async function findOwnedStagedUpload(
  id: string,
  ownerOpenId: string,
  orderId: string,
): Promise<FileAsset> {
  const asset = await prisma.fileAsset.findFirst({
    where: {
      publicPath: stagedPublicPath(id),
      kind: "TEMP_UPLOAD",
      ownerOpenId,
      orderId,
      cleanupRequestedAt: null,
      stagingExpiresAt: { gt: new Date() },
    },
  });
  if (!asset) throw new Error("临时上传文件不存在或已过期，请重新选择");
  return asset;
}

export async function promoteStagedUpload({
  id,
  ownerOpenId,
  orderId,
  orderNo,
  purpose,
}: {
  id: string;
  ownerOpenId: string;
  orderId: string;
  orderNo: string;
  purpose: StagedUploadPurpose;
}): Promise<{ publicPath: string; stagedUploadId: string }> {
  const asset = await findOwnedStagedUpload(id, ownerOpenId, orderId);
  if (asset.stagingPurpose !== purpose) {
    throw new Error("临时上传文件用途不匹配，请重新选择");
  }
  const storagePath = asset.storagePath;
  const filePath = storagePathToAbsolute(storagePath);
  let fileStat;
  try {
    fileStat = await stat(filePath);
  } catch {
    throw new Error("临时上传文件不存在，请重新选择");
  }
  if (!fileStat.isFile() || fileStat.size !== asset.size) {
    throw new Error("临时上传文件不完整，请重新选择");
  }
  const buffer = await readFile(filePath);
  const allowedTypes = stagedUploadAllowedTypes(purpose);
  const detectedMimeType = assertDetectedMimeAllowed(buffer, allowedTypes, asset.mimeType);
  const fileType = PURPOSE_FILE_TYPES[purpose];
  const extension = extensionForMime(detectedMimeType) || path.extname(storagePath).toLowerCase() || ".bin";
  const filename = await nextProcurementFileName(orderId, orderNo, fileType, extension);
  const publicPath = `/uploads/${orderId}/${filename}`;
  await writeAssetFile({
    storagePath: `${orderId}/${filename}`,
    publicPath,
    buffer,
    mimeType: detectedMimeType,
    options: { kind: "ORDER_ATTACHMENT", orderId },
  });
  return { publicPath, stagedUploadId: asset.id };
}

export async function removeStagedUpload(id: string, ownerOpenId?: string): Promise<void> {
  const asset = await prisma.fileAsset.findFirst({
    where: {
      publicPath: stagedPublicPath(id),
      kind: "TEMP_UPLOAD",
      ...(ownerOpenId ? { ownerOpenId } : {}),
    },
    select: { id: true, storagePath: true },
  });
  if (!asset) return;
  await rm(storagePathToAbsolute(asset.storagePath), { force: true });
  await prisma.fileAsset.deleteMany({ where: { id: asset.id, kind: "TEMP_UPLOAD" } });
}

export async function removeStagedUploads(ids: string[], ownerOpenId?: string): Promise<void> {
  for (const id of [...new Set(ids)]) await removeStagedUpload(id, ownerOpenId);
}
