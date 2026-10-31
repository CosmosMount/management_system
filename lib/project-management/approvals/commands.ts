import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { nextNotificationRetryAt, MAX_NOTIFICATION_ATTEMPTS } from "@/lib/notification-outbox/constants";
import { toProjectManagementServiceError, stateConflictError } from "@/lib/project-management/application/errors";
import { reviewMilestoneTx } from "@/lib/project-management/application/milestone-review-commands";
import { reviewTerminationTx } from "@/lib/project-management/application/termination-review-command";
import { approveRevisionTx, rejectRevisionTx } from "@/lib/project-management/application/revision-commands";
import { assertAuthorized } from "@/lib/project-management/authorization";
import type { ProjectManagementActor } from "@/lib/project-management/identity";
import { approvalActionSchema, approvalCommentSchema } from "@/lib/project-management/approvals/contract";
import { cardReference, enqueueApprovalCardSyncTx, loadApprovalStateTx } from "@/lib/project-management/approvals/records";

export async function approvalActorForAccount(tx: Prisma.TransactionClient, accountId: string): Promise<ProjectManagementActor> {
  const account = await tx.account.findUnique({ where: { id: accountId }, include: { person: true, identities: { where: { provider: "FEISHU", tenantId: "default" } }, systemRoles: { where: { revokedAt: null } } } });
  if (!account?.person || account.person.status !== "ACTIVE") throw stateConflictError("人员已停用或账号未绑定");
  return { accountId, personId: account.person.id, isActive: true, openId: account.identities.find((identity) => identity.openId?.trim())?.openId ?? "", systemRoles: account.systemRoles };
}

export async function acceptProjectApprovalCommand(actor: ProjectManagementActor, rawAction: unknown, rawComment: unknown, botKind: string) {
  const action = approvalActionSchema.parse(rawAction);
  const comment = approvalCommentSchema.parse(rawComment ?? "");
  if (action.decision !== "APPROVED" && !comment) throw stateConflictError("驳回或要求修订时必须填写说明");
  if (action.requestKey !== `${action.cardRef}:${action.decision}`) throw stateConflictError("卡片操作无效，请重新打开审批卡片");
  const requestHash = createHash("sha256").update(JSON.stringify({ decision: action.decision, comment, actorAccountId: actor.accountId, cardRef: action.cardRef })).digest("hex");
  return prisma.$transaction(async (tx) => {
    const card = await tx.projectApprovalCard.findUnique({ where: { id: action.cardRef } });
    if (!card || !card.cardId || card.recipientAccountId !== actor.accountId || card.botKind !== botKind) throw stateConflictError("该卡片不属于当前审批账号");
    const currentActor = await approvalActorForAccount(tx, actor.accountId);
    assertAuthorized({ actor: currentActor, action: card.kind === "MILESTONE" ? "milestone.review" : card.kind === "REVISION" ? "revision.review" : "termination.review", resource: { type: "task" } });
    if (card.kind === "REVISION" && action.decision === "REVISION_REQUIRED") throw stateConflictError("计划修订不支持此审批操作");
    const existing = await tx.projectApprovalCommand.findUnique({ where: { requestKey: action.requestKey } });
    if (existing) {
      if (existing.requestHash !== requestHash) throw stateConflictError("该操作已受理，不能更改审批意见后重复提交");
      return existing;
    }
    const state = await loadApprovalStateTx(tx, cardReference(card));
    if (card.result || state.result) throw stateConflictError("该审批已处理或失效，请查看最新结果");
    await tx.projectApprovalCommand.createMany({ data: [{ requestKey: action.requestKey, requestHash, cardRef: card.id, actorAccountId: actor.accountId, decision: action.decision, comment }], skipDuplicates: true });
    const command = await tx.projectApprovalCommand.findUniqueOrThrow({ where: { requestKey: action.requestKey } });
    if (command.requestHash !== requestHash) throw stateConflictError("该操作已受理，不能更改审批意见后重复提交");
    return command;
  }, { timeout: 2000, maxWait: 500 });
}

export async function drainProjectApprovalCommands(limit = 20) {
  let completed = 0;
  for (let index = 0; index < limit; index++) {
    const token = randomUUID();
    const claimed = await prisma.$queryRaw<Array<{ id: string; attempts: number }>>`
      UPDATE "ProjectApprovalCommand" SET "status" = 'PROCESSING', "attempts" = "attempts" + 1,
        "claimToken" = ${token}, "lockedUntil" = NOW() + INTERVAL '60 seconds', "updatedAt" = NOW()
      WHERE "id" IN (SELECT "id" FROM "ProjectApprovalCommand"
        WHERE (("status" IN ('PENDING', 'FAILED') AND "nextRunAt" <= NOW() AND "attempts" < ${MAX_NOTIFICATION_ATTEMPTS})
          OR ("status" = 'PROCESSING' AND "lockedUntil" < NOW()))
        ORDER BY "createdAt", "id" FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING "id", "attempts"`;
    const claim = claimed[0];
    if (!claim) break;
    try {
      const applied = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "ProjectApprovalCommand" WHERE "id" = ${claim.id} FOR UPDATE`;
        const command = await tx.projectApprovalCommand.findUniqueOrThrow({ where: { id: claim.id }, include: { card: true } });
        if (command.claimToken !== token || command.status !== "PROCESSING") return false;
        const actor = await approvalActorForAccount(tx, command.actorAccountId);
        const ref = cardReference(command.card);
        const state = await loadApprovalStateTx(tx, ref);
        if (command.card.result || state.result) throw stateConflictError("该审批已被处理或已失效");
        const context = { source: "FEISHU" as const, requestId: command.id };
        const decision = approvalActionSchema.shape.decision.parse(command.decision);
        if (ref.kind === "MILESTONE") await reviewMilestoneTx(tx, actor, { reviewId: ref.approvalId, result: decision, comment: command.comment }, context);
        else if (ref.kind === "TERMINATION") await reviewTerminationTx(tx, actor, { reviewId: ref.approvalId, result: decision, comment: command.comment }, context);
        else {
          const input = { revisionNodeId: ref.approvalId, expectedReviewRound: ref.reviewRound, comment: command.comment };
          if (decision === "APPROVED") await approveRevisionTx(tx, actor, input, context);
          else if (decision === "REJECTED") await rejectRevisionTx(tx, actor, input, context);
          else throw stateConflictError("计划修订不支持此审批操作");
        }
        await tx.projectApprovalCommand.update({ where: { id: command.id }, data: { status: "SUCCEEDED", completedAt: new Date(), claimToken: null, lockedUntil: null, lastError: "" } });
        return true;
      }, { timeout: 30_000 });
      if (applied) completed++;
    } catch (error) {
      const mapped = toProjectManagementServiceError(error);
      const retryable = mapped.code === "INTERNAL_ERROR" && claim.attempts < MAX_NOTIFICATION_ATTEMPTS;
      const message = mapped.code === "INTERNAL_ERROR" ? (retryable ? "审批处理暂时失败，正在重试" : "审批处理失败，请在系统中处理") : mapped.message;
      await prisma.$transaction(async (tx) => {
        const changed = await tx.projectApprovalCommand.updateMany({ where: { id: claim.id, claimToken: token, status: "PROCESSING" }, data: {
          status: retryable ? "FAILED" : "REJECTED", lastError: message, claimToken: null, lockedUntil: null,
          nextRunAt: nextNotificationRetryAt(claim.attempts), completedAt: retryable ? null : new Date(),
        } });
        if (!changed.count) return;
        const command = await tx.projectApprovalCommand.findUniqueOrThrow({ where: { id: claim.id } });
        const card = await tx.projectApprovalCard.update({ where: { id: command.cardRef }, data: { notice: message, revision: { increment: 1 } } });
        await enqueueApprovalCardSyncTx(tx, card, true);
      });
      logger.warn("project_management.approval_command.failed", { module: "project-management", action: "drainProjectApprovalCommands", requestId: claim.id, errorCode: mapped.code, attempts: claim.attempts, result: "failure" });
    }
  }
  return completed;
}
