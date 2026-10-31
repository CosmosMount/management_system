import type { Prisma, ProjectApprovalCard } from "@prisma/client";
import { buildRevisionTimelineTx } from "./timeline-snapshot";
import { buildAppUrl } from "@/lib/app-origin";
import { enqueueNotificationTx } from "@/lib/notification-outbox/enqueue-retry";
import { terminationOutcomeLabel } from "@/lib/project-management/notifications/user-facing-copy";
import {
  APPROVAL_CARD_SYNC_CHANNEL, APPROVAL_TIMELINE_CHANNEL, approvalReferenceSchema, approvalResultSchema,
  type ApprovalReference, type ApprovalResult, type ApprovalSnapshot,
} from "@/lib/project-management/approvals/contract";

type Tx = Prisma.TransactionClient;
export const formatApprovalTime = (date: Date) => new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "short", hour12: false,
}).format(date);

export function approvalEventKey(ref: ApprovalReference) {
  if (ref.kind === "REVISION") return `pm:revision:pending_review:${ref.approvalId}:round:${ref.reviewRound}`;
  return `pm:${ref.kind === "MILESTONE" ? "milestone" : "termination"}:review_submitted:${ref.approvalId}`;
}

export function cardReference(card: Pick<ProjectApprovalCard, "kind" | "approvalId" | "reviewRound">): ApprovalReference {
  return approvalReferenceSchema.parse({ version: 1, kind: card.kind, approvalId: card.approvalId, reviewRound: card.reviewRound });
}

export async function buildApprovalSnapshotTx(tx: Tx, ref: ApprovalReference, taskId: string, actorAccountId: string): Promise<ApprovalSnapshot> {
  const task = await tx.task.findUniqueOrThrow({ where: { id: taskId }, include: { project: true } });
  const details: ApprovalSnapshot["details"] = [];
  let submitterAccountId: string | null = null;
  let submittedAt = new Date();
  let title = "";
  let timeline: ApprovalSnapshot["timeline"];
  if (ref.kind === "MILESTONE") {
    const review = await tx.milestoneReview.findUniqueOrThrow({ where: { id: ref.approvalId }, include: { milestoneNode: true, evidences: { orderBy: { sortOrder: "asc" } } } });
    submitterAccountId = review.submittedByAccountId;
    submittedAt = review.createdAt;
    title = review.milestoneNode.goal;
    details.push({ label: "验收目标", value: title }, { label: "完成条件", value: review.milestoneNode.completionCriteria },
      { label: "验收要求", value: review.milestoneNode.reviewRequirements },
      { label: "提交证据", value: review.evidences.map((item, index) => `${index + 1}. ${item.note}${item.externalUrl ? `\n${item.externalUrl}` : ""}`).join("\n") || "未提交证据" });
  } else if (ref.kind === "TERMINATION") {
    const review = await tx.terminationReview.findUniqueOrThrow({ where: { id: ref.approvalId }, include: { terminationNode: true } });
    submitterAccountId = review.submittedByAccountId;
    submittedAt = review.createdAt;
    title = review.terminationNode.name;
    const unfinished = await tx.planVersionNode.count({ where: { planVersionId: task.currentPlanVersionId, nodeId: { not: review.terminationNode.nodeId }, node: { status: { in: ["PENDING", "ACTIVE"] }, type: { not: "REVISION" } } } });
    details.push({ label: "结束节点", value: title }, { label: "拟定结果", value: terminationOutcomeLabel(review.outcome) },
      { label: "申请原因", value: review.reason }, { label: "总结", value: review.summary },
      { label: "影响", value: `通过后任务将结束，${unfinished} 个尚未完成的计划节点将取消。` });
  } else {
    timeline = await buildRevisionTimelineTx(tx, taskId, ref.approvalId);
    const revision = await tx.revisionNode.findUniqueOrThrow({ where: { id: ref.approvalId }, include: { node: true, targetPlanVersion: true } });
    submitterAccountId = actorAccountId;
    title = revision.reason;
    const plans = await tx.planVersionNode.findMany({ where: { planVersionId: { in: [revision.basePlanVersionId, revision.targetPlanVersion!.id] } }, include: { node: { include: { milestone: true, termination: true } } }, orderBy: { sequence: "asc" } });
    const describe = (planId: string) => plans.filter((entry) => entry.planVersionId === planId && entry.node.type !== "REVISION").map((entry) => {
      const node = entry.node;
      return node.milestone ? `${node.milestone.goal}：${formatApprovalTime(node.milestone.expectedCompletedAt)}`
        : node.termination ? `${node.termination.name}：${formatApprovalTime(node.termination.plannedAt)}` : "";
    }).filter(Boolean).join("\n");
    details.push({ label: "修订名称", value: revision.reason }, { label: "修订内容", value: revision.node.businessDescription },
      { label: "原计划", value: describe(revision.basePlanVersionId) }, { label: "拟定计划", value: describe(revision.targetPlanVersion!.id) });
  }
  const submitter = submitterAccountId ? await tx.person.findUnique({ where: { accountId: submitterAccountId }, select: { displayName: true } }) : null;
  return { title, projectName: task.project?.name ?? "", taskTitle: task.title,
    submitterName: submitter?.displayName ?? "系统用户", submittedAt: formatApprovalTime(submittedAt),
    url: buildAppUrl(`/progress/tasks/${taskId}`), details, ...(timeline ? { timeline } : {}) };
}

export async function loadApprovalStateTx(tx: Tx, ref: ApprovalReference): Promise<{ taskId: string; reviewerAccountId: string | null; result: ApprovalResult | null }> {
  let taskId = "";
  let status: ApprovalResult["status"] | null = "EXPIRED";
  let reviewerAccountId: string | null = null;
  let reviewedAt: Date | null = null;
  let comment = "该审批已失效，请查看系统最新状态";
  if (ref.kind === "MILESTONE") {
    const review = await tx.milestoneReview.findUnique({ where: { id: ref.approvalId }, include: { milestoneNode: { include: { node: { include: { task: true } } } } } });
    if (review) {
      const node = review.milestoneNode.node;
      taskId = node.taskId;
      const newer = await tx.milestoneReview.count({ where: { milestoneNodeId: review.milestoneNodeId, revokedAt: null, OR: [{ createdAt: { gt: review.createdAt } }, { createdAt: review.createdAt, id: { gt: review.id } }] } });
      if (!review.revokedAt && !node.deletedAt && !node.task.deletedAt && !newer) {
        status = review.result === "PENDING" ? (node.task.status === "ACTIVE" && node.task.activeMilestoneNodeId === node.id ? null : "EXPIRED") : review.result;
        reviewerAccountId = review.reviewerAccountId; reviewedAt = review.reviewedAt; comment = review.comment;
      }
    }
  } else if (ref.kind === "TERMINATION") {
    const review = await tx.terminationReview.findUnique({ where: { id: ref.approvalId }, include: { terminationNode: { include: { node: { include: { task: true } } } } } });
    if (review) {
      const node = review.terminationNode.node;
      taskId = node.taskId;
      const newer = await tx.terminationReview.count({ where: { terminationNodeId: review.terminationNodeId, OR: [{ createdAt: { gt: review.createdAt } }, { createdAt: review.createdAt, id: { gt: review.id } }] } });
      if (!node.deletedAt && !node.task.deletedAt && !newer) {
        status = review.result === "PENDING" ? (node.task.status === "ACTIVE" ? null : "EXPIRED") : review.result;
        reviewerAccountId = review.reviewerAccountId; reviewedAt = review.reviewedAt; comment = review.comment;
      }
    }
  } else {
    const revision = await tx.revisionNode.findUnique({ where: { id: ref.approvalId }, include: { node: { include: { task: true } } } });
    if (revision) {
      taskId = revision.node.taskId;
      if (revision.reviewRound === ref.reviewRound && !revision.node.deletedAt && !revision.node.task.deletedAt) {
        status = revision.status === "PENDING_APPROVAL" ? (revision.node.task.status === "ACTIVE" ? null : "EXPIRED")
          : revision.status === "EFFECTIVE" ? "APPROVED" : revision.status === "REJECTED" ? "REJECTED" : "CANCELLED";
        reviewerAccountId = revision.reviewedByAccountId; reviewedAt = revision.reviewedAt; comment = revision.reviewComment;
      }
    }
  }
  const reviewer = reviewerAccountId ? await tx.person.findUnique({ where: { accountId: reviewerAccountId }, select: { displayName: true } }) : null;
  return { taskId, reviewerAccountId, result: status ? { status, reviewerName: reviewer?.displayName ?? "", reviewedAt: reviewedAt ? formatApprovalTime(reviewedAt) : "", comment } : null };
}

export async function enqueueApprovalCardSyncTx(tx: Tx, card: Pick<ProjectApprovalCard, "id" | "revision" | "recipientOpenId" | "botKind">, prioritizeOperator = false) {
  await enqueueNotificationTx(tx, { eventKey: `pm:approval-card:${card.id}:${card.revision}`, channel: APPROVAL_CARD_SYNC_CHANNEL,
    botKind: card.botKind === "approval" ? "approval" : "notification", type: "approval_card_sync",
    // Persist the operator's feedback priority without changing the card-row lock order.
    priority: prioritizeOperator ? 20 : 10,
    payload: { version: 1, cardRef: card.id, recipientOpenId: card.recipientOpenId } });
}

export async function enqueueTimelinePreparationTx(tx: Tx, card: Pick<ProjectApprovalCard, "id" | "timelineViewVersion" | "timelinePage" | "recipientOpenId" | "botKind">) {
  await enqueueNotificationTx(tx, { eventKey: `pm:approval-timeline:${card.id}:${card.timelineViewVersion}`, channel: APPROVAL_TIMELINE_CHANNEL,
    botKind: card.botKind === "approval" ? "approval" : "notification", type: "approval_timeline", priority: 10,
    payload: { version: 1, cardRef: card.id, recipientOpenId: card.recipientOpenId, page: card.timelinePage, viewVersion: card.timelineViewVersion } });
}

export async function closeApprovalCardsTx(tx: Tx, ref: ApprovalReference) {
  const eventKey = approvalEventKey(ref);
  // Keep the same outbox -> recipient lock order as delivery heartbeats.
  const outboxes = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "NotificationOutbox" WHERE "eventKey" = ${`${eventKey}:feishu`} FOR UPDATE`;
  const ids = outboxes.map((row) => row.id);
  const cancellation = { status: "CANCELED" as const, lockedUntil: null, lastError: "审批已处理或失效，取消待投递请求" };
  await tx.notificationOutbox.updateMany({ where: { id: { in: ids }, status: { in: ["PENDING", "PROCESSING", "FAILED"] } }, data: cancellation });
  await tx.notificationOutboxRecipient.updateMany({ where: { outboxId: { in: ids }, status: { in: ["PENDING", "PROCESSING", "FAILED"] } }, data: cancellation });
  await tx.inAppNotification.updateMany({ where: { eventKey: { startsWith: `${eventKey}:inapp:` }, readAt: null }, data: { readAt: new Date() } });
  const state = await loadApprovalStateTx(tx, ref);
  if (!state.result) return;
  const cards = await tx.projectApprovalCard.findMany({ where: { kind: ref.kind, approvalId: ref.approvalId, reviewRound: ref.reviewRound }, orderBy: { id: "asc" } });
  for (const card of cards) {
    if (approvalResultSchema.safeParse(card.result).success) continue;
    const updated = await tx.projectApprovalCard.update({ where: { id: card.id }, data: { result: state.result, notice: "", revision: { increment: 1 } } });
    await enqueueApprovalCardSyncTx(tx, updated, card.recipientAccountId === state.reviewerAccountId);
  }
}
