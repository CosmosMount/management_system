import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getFeishuCredentialsByBotKind, type FeishuBotKind } from "@/lib/feishu-app-config";
import { isNotificationDeliveryDisabled, isFeishuDirectMessageAllowed } from "@/lib/feishu-delivery-guard";
import { uploadFeishuGeneratedPng } from "@/lib/feishu-im-upload";
import { logger } from "@/lib/logger";
import { nextNotificationRetryAt } from "@/lib/notification-outbox/constants";
import { revisionTimelineSchema, type RevisionTimeline } from "./timeline-contract";
import { renderTimelineSvg, TIMELINE_RENDER_VERSION } from "./timeline-layout";

function assetIdentity(timeline: RevisionTimeline, page: number, botKind: FeishuBotKind) {
  const appId = getFeishuCredentialsByBotKind(botKind).appId;
  // PostgreSQL JSONB can reorder keys; schema parsing gives a stable field order at every boundary.
  const id = createHash("sha256").update(JSON.stringify({ appId, version: TIMELINE_RENDER_VERSION, page, timeline: revisionTimelineSchema.parse(timeline) })).digest("hex");
  return { id, appId };
}

export async function cachedTimelineImage(tx: Prisma.TransactionClient, timeline: RevisionTimeline | undefined, page: number, botKind: FeishuBotKind) {
  if (!timeline) return undefined;
  const asset = await tx.projectApprovalTimelineAsset.findUnique({ where: { id: assetIdentity(timeline, page, botKind).id }, select: { imageKey: true } });
  return asset?.imageKey || undefined;
}

export async function prepareTimelineImage(timeline: RevisionTimeline | undefined, page: number, botKind: FeishuBotKind, recipientOpenId: string) {
  if (!timeline || isNotificationDeliveryDisabled() || !(await isFeishuDirectMessageAllowed(recipientOpenId))) return;
  const key = assetIdentity(timeline, page, botKind);
  const asset = await prisma.projectApprovalTimelineAsset.upsert({ where: { id: key.id }, create: key, update: {} });
  if (asset.imageKey) return;
  const now = new Date();
  const token = randomUUID();
  // Each outbox request owns its retry budget; an explicit later request can recover an exhausted asset.
  const claimed = await prisma.projectApprovalTimelineAsset.updateMany({ where: {
    id: key.id, imageKey: "", nextRunAt: { lte: now },
    OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
  }, data: { claimToken: token, lockedUntil: new Date(now.getTime() + 120_000), attempts: { increment: 1 } } });
  if (!claimed.count) return;
  try {
    const png = await sharp(Buffer.from(renderTimelineSvg(timeline, page)), { limitInputPixels: 4_000_000 }).png().toBuffer();
    const imageKey = await uploadFeishuGeneratedPng(png, botKind);
    if (!imageKey) throw new Error("时间线图片上传暂未完成");
    await prisma.projectApprovalTimelineAsset.updateMany({ where: { id: key.id, claimToken: token },
      data: { imageKey, claimToken: null, lockedUntil: null, lastError: "" } });
  } catch (error) {
    const latest = await prisma.projectApprovalTimelineAsset.findUniqueOrThrow({ where: { id: key.id } });
    await prisma.projectApprovalTimelineAsset.updateMany({ where: { id: key.id, claimToken: token }, data: {
      claimToken: null, lockedUntil: null, nextRunAt: nextNotificationRetryAt(latest.attempts), lastError: "时间线图片生成或上传失败",
    } });
    logger.warn("project_management.timeline_asset.failed", { module: "project-management", action: "prepareTimelineImage", attempts: latest.attempts, error, result: "failure" });
  }
}
