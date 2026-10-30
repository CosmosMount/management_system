import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma";
import { activateTask, createTaskDraft, reviewMilestone, submitMilestoneForReview } from "../../lib/project-management/application/lifecycle-service";
import { actor, createAccountPerson, currentPlan, currentTask, grantRole, milestoneInput, taskDraftInput, terminationInput } from "./project-management-plan-mutation-fixtures";
import { withFixedServerClock } from "./fixed-server-clock";

export async function createEarlyCompletionFixture() {
  const owner = await createAccountPerson("提前完成负责人");
  const admin = await createAccountPerson("提前完成审批人");
  await grantRole(admin.account.id, "PROJECT_ADMINISTRATOR");
  const project = await prisma.project.create({ data: { name: `提前完成项目 ${randomUUID()}`, description: "回归", status: "ACTIVE", requesterAccountId: owner.account.id } });
  const now = Date.now();
  const day = 86_400_000;
  const at = (days: number) => new Date(now + days * day).toISOString();
  const termination = { ...terminationInput(8), plannedAt: at(10) };
  const draft = await createTaskDraft(actor(admin), {
    ...taskDraftInput({ ownerPersonId: owner.person.id, reviewerPersonId: admin.person.id }),
    projectId: project.id,
    plannedStartAt: at(-7),
    milestones: [
      { ...milestoneInput("A 已完成", 2), expectedCompletedAt: at(-2) },
      { ...milestoneInput("B 提前完成", 4), expectedCompletedAt: at(7) },
      { ...milestoneInput("C 后续节点", 6), expectedCompletedAt: at(9) },
    ],
    termination,
  });
  await activateTask(actor(owner), { taskId: draft.taskId, expectedLockVersion: draft.lockVersion });
  const basePlan = await currentPlan(draft.taskId);
  const milestones = basePlan.nodes.filter((entry) => entry.node.milestone);
  const completedAt = new Date(now - 1_000).toISOString();
  for (const [index, time] of [at(-3), completedAt].entries()) {
    await withFixedServerClock(time, async () => {
      const review = await submitMilestoneForReview(actor(owner), {
        milestoneNodeId: milestones[index]!.nodeId,
        idempotencyKey: `early-review-${randomUUID()}`,
        evidences: [{ kind: "TEXT", note: "提前完成验收证据", sortOrder: 0 }],
      });
      await reviewMilestone(actor(admin), { reviewId: review.reviewId, result: "APPROVED", comment: "验收通过" });
    });
  }
  const task = await currentTask(draft.taskId);
  return {
    owner, admin, project, taskId: draft.taskId, basePlan,
    milestoneA: milestones[0]!, milestoneB: milestones[1]!, milestoneC: milestones[2]!, completedAt,
    rangeStart: at(-8), rangeEnd: at(12),
    revisionInput: {
      taskId: draft.taskId, basePlanVersionId: task.currentPlanVersionId, baseTaskLockVersion: task.lockVersion,
      reason: "提前完成后调整计划", description: "将后续节点安排到 B 原计划时间之前",
      replacementMilestones: [{ ...milestoneInput("C 提前后的节点", 6), expectedCompletedAt: at(1) }],
      termination: { ...termination, plannedAt: at(2) }, idempotencyKey: `early-revision-${randomUUID()}`,
    },
  };
}
