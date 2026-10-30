import { prisma } from "@/lib/prisma";
import { assertAuthorized } from "@/lib/project-management/authorization";
import { stateConflictError } from "@/lib/project-management/application/errors";
import type { ProjectManagementActor } from "@/lib/project-management/identity";
import { approvalActorForAccount } from "./commands";
import { approvalSnapshotSchema } from "./contract";
import { timelinePageActionSchema } from "./timeline-contract";
import { timelinePages } from "./timeline-layout";
import { enqueueApprovalCardSyncTx, enqueueTimelinePreparationTx } from "./records";
import { z } from "zod";

export async function acceptTimelinePage(actor: ProjectManagementActor, raw: unknown, rawComment: unknown, botKind: string) {
  const action = timelinePageActionSchema.parse(raw);
  const commentDraft = z.string().max(1000, "审批意见不能超过 1000 字").parse(rawComment ?? "");
  return prisma.$transaction(async (tx) => {
    const card = await tx.projectApprovalCard.findUnique({ where: { id: action.cardRef } });
    if (!card?.cardId || card.kind !== "REVISION" || card.recipientAccountId !== actor.accountId || card.botKind !== botKind) throw stateConflictError("该卡片不属于当前审批账号");
    assertAuthorized({ actor: await approvalActorForAccount(tx, actor.accountId), action: "revision.review", resource: { type: "task" } });
    const timeline = approvalSnapshotSchema.parse(card.snapshot).timeline;
    if (!timeline || action.page >= timelinePages(timeline).length) throw stateConflictError("时间线页码无效，请重新打开卡片");
    // Compare-and-swap makes duplicate and delayed navigation callbacks harmless, including A→B→A.
    const changed = await tx.projectApprovalCard.updateMany({ where: { id: card.id, timelineViewVersion: action.viewVersion }, data: {
      timelinePage: action.page, timelineViewVersion: { increment: 1 }, revision: { increment: 1 },
      ...(!card.result ? { commentDraft } : {}),
    } });
    if (!changed.count) return false;
    const updated = await tx.projectApprovalCard.findUniqueOrThrow({ where: { id: card.id } });
    await enqueueApprovalCardSyncTx(tx, updated, true);
    await enqueueTimelinePreparationTx(tx, updated);
    return true;
  }, { timeout: 2000, maxWait: 500 });
}
