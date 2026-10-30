import { createHash } from "node:crypto";
import { z } from "zod";
import type { NotificationOutbox, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { buildAppUrl } from "@/lib/app-origin";
import { sendFeishuDirectMessage, type FeishuSendResult } from "@/lib/feishu-message";
import type { FeishuBotKind } from "@/lib/feishu-app-config";
import { updateCardKitInstanceResilient } from "@/lib/feishu-cardkit";
import { isNotificationDeliveryDisabled, isFeishuDirectMessageAllowed } from "@/lib/feishu-delivery-guard";
import { CanceledNotificationError, NonRetryableNotificationError, type NotificationChannelAdapter } from "@/lib/notification-channel-adapter";
import type { ProjectManagementNotificationPayload } from "@/lib/project-management/notifications/contract";
import { APPROVAL_CARD_SYNC_CHANNEL, approvalResultSchema, approvalSnapshotSchema } from "@/lib/project-management/approvals/contract";
import { buildProjectApprovalCard } from "@/lib/project-management/approvals/card";
import { cardReference, enqueueApprovalCardSyncTx, enqueueTimelinePreparationTx, loadApprovalStateTx } from "@/lib/project-management/approvals/records";
import { cachedTimelineImage, prepareTimelineImage } from "@/lib/project-management/approvals/timeline-assets";

export async function eligibleProjectApprovalRecipients(openIds: string[]) {
  const identities = await prisma.accountIdentity.findMany({ where: {
    provider: "FEISHU", tenantId: "default", openId: { in: openIds }, account: {
      person: { is: { status: "ACTIVE" } }, systemRoles: { some: {
        role: { in: ["SUPER_ADMINISTRATOR", "PROJECT_ADMINISTRATOR"] }, revokedAt: null, team: "", techGroup: "",
      } },
    },
  }, select: { openId: true, accountId: true } });
  return identities;
}

export async function sendProjectApprovalCard(row: NotificationOutbox, payload: ProjectManagementNotificationPayload, recipientOpenId: string): Promise<FeishuSendResult> {
  if (!payload.approval || !payload.taskId) throw new NonRetryableNotificationError("审批卡片缺少业务绑定");
  const approval = payload.approval;
  const identity = (await eligibleProjectApprovalRecipients([recipientOpenId]))[0];
  if (!identity) throw new CanceledNotificationError("收件人已不具备审批权限");
  const delivered = await prisma.projectApprovalCard.findFirst({ where: { outboxId: row.id, recipientAccountId: identity.accountId, sentAt: { not: null } } });
  if (delivered) return { status: "sent", botKind: delivered.botKind === "approval" ? "approval" : "notification",
    receiveId: delivered.receiveId, receiveIdType: delivered.receiveIdType === "union_id" ? "union_id" : "open_id", fallbackUsed: delivered.botKind !== "approval", cardId: delivered.cardId ?? undefined, messageId: delivered.messageId ?? undefined };
  const unique = (botKind: FeishuBotKind) => ({ outboxId_recipientAccountId_botKind: { outboxId: row.id, recipientAccountId: identity.accountId, botKind } });
  const snapshot = { ...approval.snapshot, url: buildAppUrl(payload.linkPath, payload.appOrigin) };
  const sent = await sendFeishuDirectMessage({ recipientOpenId, botKind: "approval", purpose: "approval_request",
    idempotencyKey: createHash("sha256").update(`${row.id}:${identity.accountId}`).digest("hex").slice(0, 32),
    message: { type: "cardkit", card: {}, persistence: {
      async load(botKind) {
        if (!(await eligibleProjectApprovalRecipients([recipientOpenId])).length) throw new CanceledNotificationError("收件人已不具备审批权限");
        const state = await loadApprovalStateTx(prisma, approval.reference);
        if (state.result || state.taskId !== payload.taskId) throw new CanceledNotificationError("审批已处理或失效，取消卡片投递");
        const card = await prisma.projectApprovalCard.upsert({ where: unique(botKind), update: {}, create: {
          outboxId: row.id, recipientAccountId: identity.accountId, recipientOpenId, botKind,
          kind: approval.reference.kind, approvalId: approval.reference.approvalId, reviewRound: approval.reference.reviewRound,
          taskId: payload.taskId!, snapshot,
        } });
        // Feishu's message UUID deduplication is bounded. Never blindly resend
        // an uncertain delivery after that window, even on a manual outbox retry.
        if (card.sendStartedAt && Date.now() - card.sendStartedAt.getTime() > 50 * 60_000) throw new NonRetryableNotificationError("审批卡片发送结果待核查，请检查飞书送达记录后处理");
        await prisma.projectApprovalCard.update({ where: { id: card.id }, data: { sendStartedAt: card.sendStartedAt ?? new Date() } });
        const storedSnapshot = approvalSnapshotSchema.parse(card.snapshot);
        await prepareTimelineImage(storedSnapshot.timeline, card.timelinePage, botKind, recipientOpenId);
        const imageKey = await cachedTimelineImage(prisma, storedSnapshot.timeline, card.timelinePage, botKind);
        return { cardId: card.cardId ?? undefined, card: buildProjectApprovalCard({ id: card.id, reference: approval.reference, snapshot: storedSnapshot,
          timelineView: { imageKey, page: card.timelinePage, viewVersion: card.timelineViewVersion }, commentDraft: card.commentDraft }) };
      },
      async created(botKind, cardId) { await prisma.projectApprovalCard.update({ where: unique(botKind), data: { cardId } }); },
    } },
    logContext: { action: "sendProjectApprovalCard", channel: row.channel, eventKey: row.eventKey, entityType: payload.entityType, entityId: payload.entityId },
  });
  if (sent.status === "skipped") return sent;
  await prisma.$transaction(async (tx) => {
    const state = await loadApprovalStateTx(tx, approval.reference);
    const card = await tx.projectApprovalCard.update({ where: unique(sent.botKind), data: {
      sentAt: new Date(), messageId: sent.messageId, receiveId: sent.receiveId, receiveIdType: sent.receiveIdType,
      ...(state.result ? { result: state.result } : {}), revision: { increment: 1 },
    } });
    await enqueueApprovalCardSyncTx(tx, card);
    if (approval.snapshot.timeline) await enqueueTimelinePreparationTx(tx, card);
  });
  return sent;
}

const syncPayloadSchema = z.object({ version: z.literal(1), cardRef: z.string().uuid(), recipientOpenId: z.string().min(1) }).strict();
function parseSyncPayload(row: NotificationOutbox) {
  let raw: unknown;
  try { raw = JSON.parse(row.payload); } catch { throw new NonRetryableNotificationError("审批卡片更新载荷无效"); }
  const parsed = syncPayloadSchema.safeParse(raw);
  if (!parsed.success || row.type !== "approval_card_sync") throw new NonRetryableNotificationError("审批卡片更新载荷无效");
  return parsed.data;
}

export const projectApprovalCardSyncChannel: NotificationChannelAdapter = {
  channel: APPROVAL_CARD_SYNC_CHANNEL,
  async resolveRecipientPlan(row) {
    const payload = parseSyncPayload(row);
    return { supported: true, openIds: [payload.recipientOpenId], requiresDirectRecipient: true };
  },
  async sendToRecipient(row, openId) {
    const payload = parseSyncPayload(row);
    if (openId !== payload.recipientOpenId) throw new NonRetryableNotificationError("审批卡片收件人不一致");
    if (isNotificationDeliveryDisabled() || !(await isFeishuDirectMessageAllowed(openId))) throw new Error("审批卡片更新被投递保护阻止");
    const eligible = await eligibleProjectApprovalRecipients([openId]);
    if (!eligible.length) throw new CanceledNotificationError("收件人已停用或撤销审批权限");
    return prisma.$transaction(async (tx) => {
      // Serialize remote updates without locking the card row across network I/O:
      // business approvals must remain free to close cards while Feishu is slow.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pm:approval-card-sync:${payload.cardRef}`}, 0))`;
      const card = await tx.projectApprovalCard.findUniqueOrThrow({ where: { id: payload.cardRef } });
      if (card.recipientOpenId !== openId || card.recipientAccountId !== eligible[0]!.accountId || card.botKind !== row.botKind) throw new NonRetryableNotificationError("审批卡片投递绑定不一致");
      if (!card.cardId) throw new Error("审批卡片实例尚未创建，稍后重试");
      const ref = cardReference(card);
      const stored = approvalResultSchema.safeParse(card.result);
      const result = stored.success ? stored.data : (await loadApprovalStateTx(tx, ref)).result;
      const snapshot = approvalSnapshotSchema.parse(card.snapshot);
      const imageKey = await cachedTimelineImage(tx, snapshot.timeline, card.timelinePage, card.botKind === "approval" ? "approval" : "notification");
      const rendered = buildProjectApprovalCard({ id: card.id, reference: ref, snapshot, result, notice: result ? "" : card.notice,
        timelineView: { imageKey, page: card.timelinePage, viewVersion: card.timelineViewVersion }, commentDraft: card.commentDraft });
      const sequence = await updateCardKitInstanceResilient(card.cardId, rendered, card.sequence + 1, card.botKind === "approval" ? "approval" : "notification");
      await tx.projectApprovalCard.update({ where: { id: card.id }, data: { sequence } });
      // A decision committed during the request owns the final result. Its
      // queued sync will render that result after this serialized update.
      if (result && !stored.success) await tx.projectApprovalCard.updateMany({ where: { id: card.id, revision: card.revision }, data: { result: result as Prisma.InputJsonValue } });
      return { receiveId: card.receiveId || openId, receiveIdType: card.receiveIdType === "union_id" ? "union_id" as const : "open_id" as const };
    }, { timeout: 30_000 });
  },
  async sendComposite() { throw new NonRetryableNotificationError("审批卡片更新必须逐收件人投递"); },
};
