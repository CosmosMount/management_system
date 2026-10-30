import type { Prisma } from "@prisma/client";
import { inspectRevisionTargetStructure } from "@/lib/project-management/domain/revision-target-structure";
import { inspectPlanChronology } from "@/lib/project-management/domain/plan-chronology";
import { stateConflictError } from "@/lib/project-management/application/errors";
import { revisionTimelineSchema, type RevisionTimeline } from "./timeline-contract";

export async function buildRevisionTimelineTx(tx: Prisma.TransactionClient, taskId: string, revisionId: string): Promise<RevisionTimeline> {
  const task = await tx.task.findUniqueOrThrow({ where: { id: taskId }, select: { currentPlanVersionId: true } });
  const include = { nodes: { orderBy: { sequence: "asc" as const }, include: { node: { include: {
    milestone: true, termination: true, revision: true, planVersionEntries: { select: { planVersionId: true } },
  } } } } };
  const revision = await tx.revisionNode.findUniqueOrThrow({ where: { id: revisionId }, include: {
    node: true, basePlanVersion: { include }, targetPlanVersion: { include },
  } });
  const base = revision.basePlanVersion;
  const target = revision.targetPlanVersion;
  // Submission owns the task lock; freezing both plans here keeps every recipient on this review round.
  if (!target || revision.node.taskId !== taskId || revision.status !== "PENDING_APPROVAL" ||
    base.id !== task.currentPlanVersionId || base.taskId !== taskId || target.taskId !== taskId ||
    target.baseVersionId !== base.id || target.revisionNodeId !== revision.id || target.status !== "DRAFT" ||
    target.nodes.some((entry) => entry.node.taskId !== taskId || entry.node.deletedAt) ||
    inspectRevisionTargetStructure({ basePlan: base, targetPlan: target, targetPlanVersionId: target.id,
      revisionId, revisionTaskNodeId: revision.nodeId }).length) {
    throw stateConflictError("修订计划关联或结构已变化，请刷新后重新提交");
  }
  const plan = (value: typeof base): RevisionTimeline["before"] => {
    if (value.id === target.id && inspectPlanChronology({ plannedStartAt: value.plannedStartAt,
      nodes: value.nodes.map((entry) => ({ nodeId: entry.nodeId, sequence: entry.sequence, isCarryForward: entry.isCarryForward, type: entry.node.type,
        status: entry.node.status, expectedCompletedAt: entry.node.milestone?.expectedCompletedAt,
        completedAt: entry.node.milestone?.completedAt, plannedAt: entry.node.termination?.plannedAt })) }).length) {
      throw stateConflictError("计划时间信息异常，请检查后重新提交");
    }
    return { id: value.id, versionNo: value.versionNo, plannedStartAt: value.plannedStartAt?.toISOString() ?? null,
      nodes: value.nodes.map(({ node, isCarryForward }) => ({
        id: node.id, kind: node.type, title: node.milestone?.goal ?? node.revision?.reason ?? node.termination?.name ?? "未命名节点",
        status: node.revision?.status === "EFFECTIVE" ? "COMPLETED" : node.status,
        plannedAt: (node.milestone?.expectedCompletedAt ?? node.revision?.revisionAt ?? node.termination!.plannedAt).toISOString(),
        completedAt: (node.milestone?.completedAt ?? (node.termination?.outcome === "SUCCESS" ? node.termination.confirmedAt : null))?.toISOString() ?? null,
        carryForward: isCarryForward,
      })) };
  };
  return revisionTimelineSchema.parse({ version: 1, capturedAt: new Date().toISOString(), revisionAt: revision.revisionAt.toISOString(), before: plan(base), after: plan(target) });
}
