// @playwright-project node-db
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";
import { approveRevision, createRevision, rejectRevision, reviseRejectedRevision, reviewMilestone, submitMilestoneForReview, submitTerminationForReview, reviewTermination } from "../lib/project-management/application/lifecycle-service";
import { getTaskWorkspace } from "../lib/project-management/queries/task-queries";
import { getProjectDetail, locateProjectTimelineFocus } from "../lib/project-management/queries/project-detail-queries";
import { getTimeCanvasData } from "../lib/project-management/queries/time-canvas-queries";
import { timeCanvasDataToModel } from "../components/project-management/time-canvas/adapter";
import { createEarlyCompletionFixture } from "./helpers/early-completion-fixtures";
import { actor, createAccountPerson, currentPlan, expectServiceError, mutationSideEffectCounts } from "./helpers/project-management-plan-mutation-fixtures";

test("early completion permits revision, resubmission and approval without rewriting historical planned times", async () => {
  const fixture = await createEarlyCompletionFixture();
  const { owner, admin, taskId, milestoneB, revisionInput } = fixture;
  const before = await mutationSideEffectCounts(taskId);
  const outsider = await createAccountPerson("无权修订提前完成节点");
  await expectServiceError(createRevision(actor(outsider), revisionInput), "FORBIDDEN");
  await expectServiceError(createRevision(actor(owner), { ...revisionInput, baseTaskLockVersion: revisionInput.baseTaskLockVersion - 1 }), "PLAN_VERSION_CONFLICT");
  await expectServiceError(createRevision(actor(owner), { ...revisionInput, replacementMilestones: [{ ...revisionInput.replacementMilestones[0], expectedCompletedAt: fixture.completedAt }] }), "PLAN_CHRONOLOGY_INVALID");
  expect(await mutationSideEffectCounts(taskId)).toEqual(before);

  const results = await Promise.all([createRevision(actor(owner), revisionInput), createRevision(actor(owner), revisionInput)]);
  expect(results.map((result) => result.created).sort()).toEqual([false, true]);
  const revision = results[0]!;
  const originalRevision = await prisma.revisionNode.findUniqueOrThrow({ where: { id: revision.revisionNodeId } });
  await rejectRevision(actor(admin), { revisionNodeId: revision.revisionNodeId, comment: "补充说明" });
  const candidate = await prisma.taskPlanVersion.findUniqueOrThrow({ where: { id: revision.targetPlanVersionId! } });
  await reviseRejectedRevision(actor(owner), {
    revisionNodeId: revision.revisionNodeId, expectedTargetPlanUpdatedAt: candidate.updatedAt.toISOString(),
    reason: "提前调整重提", description: "保留提前完成节点及原始计划", replacementMilestones: revisionInput.replacementMilestones, termination: revisionInput.termination,
  });
  await approveRevision(actor(admin), { revisionNodeId: revision.revisionNodeId, expectedReviewRound: 2, comment: "通过" });
  const afterApproval = await mutationSideEffectCounts(taskId);
  await approveRevision(actor(admin), { revisionNodeId: revision.revisionNodeId, expectedReviewRound: 2, comment: "通过" });
  expect(await mutationSideEffectCounts(taskId)).toEqual(afterApproval);
  const current = await currentPlan(taskId);
  expect(current.id).toBe(revision.targetPlanVersionId);
  expect(current.nodes.find((entry) => entry.nodeId === milestoneB.nodeId)).toMatchObject({ isCarryForward: true, node: { status: "COMPLETED", milestone: { expectedCompletedAt: milestoneB.node.milestone!.expectedCompletedAt, completedAt: new Date(fixture.completedAt) } } });
  expect((await prisma.taskPlanVersion.findUniqueOrThrow({ where: { id: fixture.basePlan.id } })).snapshotHash).toBe(fixture.basePlan.snapshotHash);
  expect(await prisma.revisionNode.findUniqueOrThrow({ where: { id: revision.revisionNodeId } })).toMatchObject({ revisionAt: originalRevision.revisionAt, status: "EFFECTIVE", reviewRound: 2 });
  expect((await getTaskWorkspace({ actor: actor(owner), taskId })).currentPlan.chronologyCompatibilityIssues).toEqual([]);
  for (const round of [1, 2]) {
    expect(await prisma.notificationOutbox.count({ where: { eventKey: `pm:revision:pending_review:${revision.revisionNodeId}:round:${round}:feishu` } })).toBe(1);
  }
  const successor = current.nodes.find((entry) => entry.node.status === "ACTIVE" && entry.node.milestone)!;
  const review = await submitMilestoneForReview(actor(owner), { milestoneNodeId: successor.nodeId, idempotencyKey: randomUUID() });
  await reviewMilestone(actor(admin), { reviewId: review.reviewId, result: "APPROVED", comment: "完成 C" });
  const terminal = current.nodes.find((entry) => entry.node.termination)!;
  const ending = await submitTerminationForReview(actor(owner), { terminationNodeId: terminal.nodeId, outcome: "SUCCESS", idempotencyKey: randomUUID() });
  await reviewTermination(actor(admin), { reviewId: ending.reviewId, result: "APPROVED", comment: "提前正常结束" });
  const confirmed = await prisma.terminationNode.findUniqueOrThrow({ where: { nodeId: terminal.nodeId } });
  expect(confirmed.confirmedAt!.getTime()).toBeLessThan(confirmed.plannedAt.getTime());
  const project = await getProjectDetail({ actor: actor(owner), projectId: fixture.project.id });
  expect(project.tasks[0]!.currentPlan.nodes.find((node) => node.id === terminal.nodeId)?.timelineAt).toBe(confirmed.confirmedAt!.toISOString());
  const canvas = await getTimeCanvasData({ actor: actor(owner), input: { scope: { kind: "TASK_SCOPED", taskId }, groupBy: "TASK", taskIds: [taskId], rangeStart: fixture.rangeStart, rangeEnd: fixture.rangeEnd } });
  expect(canvas.anchors[0]!.nodes.find((node) => node.id === terminal.nodeId)).toMatchObject({ plannedAt: confirmed.plannedAt.toISOString(), timelineAt: confirmed.confirmedAt!.toISOString() });
});

test("task, project, people and resource anchors use actual early completion and retain plannedAt", async () => {
  const fixture = await createEarlyCompletionFixture();
  const viewer = actor(fixture.owner);
  const workspace = await getTaskWorkspace({ actor: viewer, taskId: fixture.taskId });
  expect(workspace.currentPlan.nodes.find((node) => node.nodeId === fixture.milestoneB.nodeId)?.milestone?.completedAt).toBe(fixture.completedAt);
  const project = await getProjectDetail({ actor: viewer, projectId: fixture.project.id });
  expect(project.tasks[0]!.currentPlan.nodes.find((node) => node.id === fixture.milestoneB.nodeId)?.timelineAt).toBe(fixture.completedAt);
  expect(await locateProjectTimelineFocus({ actor: viewer, projectId: fixture.project.id, focus: fixture.milestoneB.nodeId })).toMatchObject({ centerMs: Date.parse(fixture.completedAt) });
  for (const groupBy of ["TASK", "PERSON"] as const) {
    const data = await getTimeCanvasData({ actor: viewer, input: { scope: { kind: "TASK_SCOPED", taskId: fixture.taskId }, groupBy, taskIds: [fixture.taskId], rangeStart: fixture.rangeStart, rangeEnd: fixture.rangeEnd } });
    const node = data.anchors[0]!.nodes.find((entry) => entry.id === fixture.milestoneB.nodeId)!;
    expect(node).toMatchObject({ timelineAt: fixture.completedAt, plannedAt: fixture.milestoneB.node.milestone!.expectedCompletedAt.toISOString() });
    const model = timeCanvasDataToModel(data, "TASK_WORKBENCH");
    expect(model.anchors.find((anchor) => anchor.id === node.id)?.atMs).toBe(Date.parse(fixture.completedAt));
  }
  // Older completed records with no completion instant must keep their baseline.
  await prisma.milestoneNode.update({ where: { nodeId: fixture.milestoneB.nodeId }, data: { completedAt: null } });
  await expectServiceError(createRevision(viewer, { ...fixture.revisionInput, idempotencyKey: randomUUID() }), "PLAN_CHRONOLOGY_INVALID");
});
