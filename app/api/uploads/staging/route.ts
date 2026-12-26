import { createWriteStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { appOriginFromHostHeaders } from "@/lib/app-origin";
import { getUserRoles } from "@/lib/permissions";
import { canUploadApplicantDocs, canSupplementApplicantDocs, canUploadFinanceScreenshot } from "@/lib/permissions";
import { reimbursementAccountSelect } from "@/lib/procurement-reimburser";
import { requireActiveProcurementUser } from "@/lib/active-account";
import { prisma } from "@/lib/prisma";
import {
  assertDetectedMimeAllowed,
  declaredTypeAllowed,
} from "@/lib/upload-mime";
import {
  registerStagedUpload,
  isStagedUploadPurpose,
  stagedUploadAllowedTypes,
  STAGED_UPLOAD_MAX_SIZE,
  type StagedUploadPurpose,
  removeStagedUpload,
} from "@/lib/staged-upload";
import { storagePathToAbsolute } from "@/lib/upload-paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(message: string, status = 400) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}

async function authorizeUpload(
  openId: string,
  orderId: string,
  purpose: StagedUploadPurpose,
) {
  const order = await prisma.purchaseOrder.findUnique({
    where: { id: orderId },
    include: {
      initiator: { select: { openId: true } },
      reimbursementAccount: { select: reimbursementAccountSelect },
    },
  });
  if (!order) throw new Error("订单不存在");

  if (purpose === "invoice" || purpose === "item-photo") {
    const allowed =
      canUploadApplicantDocs(order.status, openId, order.initiator.openId) ||
      canSupplementApplicantDocs(order.status, openId, order.initiator.openId);
    if (!allowed) throw new Error("无上传权限");
    return order;
  }

  const roles = await getUserRoles(openId);
  const scope = {
    team: order.team,
    techGroup: order.techGroup,
    reimbursementOpenId:
      order.reimbursementAccount?.person?.status === "ACTIVE"
        ? order.reimbursementAccount.reimbursementUser?.openId
        : null,
  };
  if (!canUploadFinanceScreenshot(order.status, roles, scope, openId)) {
    throw new Error("无报销操作权限");
  }
  return order;
}

export async function POST(request: NextRequest) {
  const origin = appOriginFromHostHeaders(request.headers);
  if (!origin || request.headers.get("origin") !== origin) {
    return json("请从本站页面上传文件", 403);
  }

  const session = await auth();
  const openId = session?.user?.openId;
  if (!openId) return json("未登录", 401);

  const orderId = request.nextUrl.searchParams.get("orderId") ?? "";
  const purposeValue = request.nextUrl.searchParams.get("purpose") ?? "";
  const clientUploadId = request.headers.get("x-upload-client-id")?.trim() ?? "";
  if (!orderId || !isStagedUploadPurpose(purposeValue) || !/^[A-Za-z0-9_-]{8,160}$/.test(clientUploadId)) {
    return json("上传参数无效");
  }
  const purpose = purposeValue;

  try {
    await requireActiveProcurementUser(openId);
    await authorizeUpload(openId, orderId, purpose);

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > STAGED_UPLOAD_MAX_SIZE) {
      return json("文件大小不能超过 20MB");
    }
    if (!request.body) return json("文件内容为空");

    const id = randomUUID();
    const storagePath = `.staging/${id}`;
    const fullPath = storagePathToAbsolute(storagePath);
    await mkdir(storagePathToAbsolute(".staging"), { recursive: true });
    let size = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > STAGED_UPLOAD_MAX_SIZE) {
          callback(new Error("文件大小不能超过 20MB"));
          return;
        }
        callback(null, chunk);
      },
    });

    try {
      await pipeline(
        Readable.fromWeb(request.body as unknown as import("node:stream/web").ReadableStream),
        limiter,
        createWriteStream(fullPath, { flags: "wx" }),
      );
      if (size === 0) {
        await rm(fullPath, { force: true });
        return json("文件内容为空");
      }
      const buffer = await readFile(fullPath);
      const declaredMimeType = request.headers.get("content-type") ?? "";
      const allowedTypes = stagedUploadAllowedTypes(purpose);
      if (!declaredTypeAllowed(declaredMimeType, allowedTypes)) {
        throw new Error(`不支持的文件类型: ${declaredMimeType || "未知类型"}`);
      }
      const detectedMimeType = assertDetectedMimeAllowed(
        buffer,
        allowedTypes,
        declaredMimeType,
      );
      const result = await registerStagedUpload({
        id,
        ownerOpenId: openId,
        orderId,
        purpose,
        clientUploadId,
        mimeType: detectedMimeType,
        size,
      });
      if (result.id !== id) await rm(fullPath, { force: true });
      return NextResponse.json(result, { headers: { "Cache-Control": "no-store, max-age=0" } });
    } catch (error) {
      await rm(fullPath, { force: true });
      throw error;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "文件上传失败，请重试";
    return json(message, message === "未登录" ? 401 : 400);
  }
}

export async function DELETE(request: NextRequest) {
  const origin = appOriginFromHostHeaders(request.headers);
  if (!origin || request.headers.get("origin") !== origin) return json("请求来源无效", 403);
  const session = await auth();
  const openId = session?.user?.openId;
  if (!openId) return json("未登录", 401);
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{20,80}$/i.test(id)) return json("上传文件参数无效");
  await removeStagedUpload(id, openId);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, max-age=0" } });
}
