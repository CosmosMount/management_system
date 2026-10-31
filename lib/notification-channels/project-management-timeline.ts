import { z } from "zod";
import type { NotificationOutbox } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isNotificationDeliveryDisabled, isFeishuDirectMessageAllowed } from "@/lib/feishu-delivery-guard";
import { CanceledNotificationError, NonRetryableNotificationError, type NotificationChannelAdapter } from "@/lib/notification-channel-adapter";
import { APPROVAL_TIMELINE_CHANNEL, approvalSnapshotSchema } from "@/lib/project-management/approvals/contract";
import { cachedTimelineImage, prepareTimelineImage } from "@/lib/project-management/approvals/timeline-assets";
import { enqueueApprovalCardSyncTx } from "@/lib/project-management/approvals/records";
import { eligibleProjectApprovalRecipients } from "./project-management-approval";

const payloadSchema = z.object({ version: z.literal(1), cardRef: z.string().uuid(), recipientOpenId: z.string().min(1),
  page: z.number().int().nonnegative(), viewVersion: z.number().int().nonnegative() }).strict();
function parsePayload(row: NotificationOutbox) {
  let raw: unknown;
  try { raw = JSON.parse(row.payload); } catch { throw new NonRetryableNotificationError("时间线加载载荷无效"); }
  const parsed = payloadSchema.safeParse(raw);
  if (!parsed.success || row.type !== "approval_timeline") throw new NonRetryableNotificationError("时间线加载载荷无效");
  return parsed.data;
}

// The general outbox handles expensive images. The dedicated result worker never claims this channel.
export const projectApprovalTimelineChannel: NotificationChannelAdapter = {
  channel: APPROVAL_TIMELINE_CHANNEL,
  async resolveRecipientPlan(row) {
    return { supported: true, openIds: [parsePayload(row).recipientOpenId], requiresDirectRecipient: true };
  },
  async sendToRecipient(row, openId) {
    const payload = parsePayload(row);
    if (payload.recipientOpenId !== openId) throw new NonRetryableNotificationError("时间线收件人不一致");
    if (isNotificationDeliveryDisabled() || !(await isFeishuDirectMessageAllowed(openId))) throw new Error("时间线加载被投递保护阻止");
    const eligible = await eligibleProjectApprovalRecipients([openId]);
    if (!eligible.length) throw new CanceledNotificationError("收件人已停用或撤销审批权限");
    const card = await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: payload.cardRef } });
    if (card.recipientOpenId !== openId || card.recipientAccountId !== eligible[0]!.accountId || card.botKind !== row.botKind) throw new NonRetryableNotificationError("时间线卡片绑定不一致");
    if (card.timelineViewVersion !== payload.viewVersion || card.timelinePage !== payload.page) throw new CanceledNotificationError("时间线页面已切换");
    const timeline = approvalSnapshotSchema.parse(card.snapshot).timeline;
    if (!timeline) throw new CanceledNotificationError("历史卡片没有时间线快照");
    const botKind = card.botKind === "approval" ? "approval" : "notification";
    await prepareTimelineImage(timeline, payload.page, botKind, openId);
    if (!(await cachedTimelineImage(prisma, timeline, payload.page, botKind))) throw new Error("时间线图片暂未就绪，稍后重试");
    await prisma.$transaction(async (tx) => {
      // A late image must not restore an old page or an old approval state.
      const updated = await tx.projectApprovalCard.updateMany({ where: { id: card.id, timelineViewVersion: payload.viewVersion, timelinePage: payload.page }, data: { revision: { increment: 1 } } });
      if (updated.count) await enqueueApprovalCardSyncTx(tx, await tx.projectApprovalCard.findUniqueOrThrow({ where: { id: card.id } }), true);
    });
    return { receiveId: card.receiveId || openId, receiveIdType: card.receiveIdType === "union_id" ? "union_id" : "open_id" };
  },
  async sendComposite() { throw new NonRetryableNotificationError("时间线加载必须逐收件人处理"); },
};
