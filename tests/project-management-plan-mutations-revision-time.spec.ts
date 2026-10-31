// @playwright-project node-db
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { withFixedServerClock } from "./helpers/fixed-server-clock";
import { activateTask, approveRevision, cancelRevision, createRevision, createTaskDraft, rejectRevision, reviseRejectedRevision } from "../lib/project-management/application/lifecycle-service";
import { prisma } from "../lib/prisma";
import { hashLifecycleRequest } from "../lib/project-management/application/lifecycle-plan-audit";
import { createRevisionInputSchema } from "../lib/project-management/validations/lifecycle";

import {
  actor,
  createAccountPerson,
  createDraft,
  currentPlan,
  currentTask,
  expectServiceError,
  grantRole,
  iso,
  milestoneInput,
  mutationSideEffectCounts,
  taskDraftInput,
  terminationInput,
} from "./helpers/project-management-plan-mutation-fixtures";

test.describe("project management plan mutations project-management-plan-mutations-revision-time", () => {
  test("Revision uses the server creation time and preserves it through concurrent retry, resubmit and approval", async () => {
    const { owner, admin, taskId, input } = await createCurrentTimeFixture();
    const beforeCreate = Date.now();
    const results = await Promise.all([
      createRevision(actor(owner), { ...input, revisionAt: "2000-01-01T00:00:00Z" }),
      createRevision(actor(owner), input),
    ]);
    const afterCreate = Date.now();
    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
    expect(results[0]!.revisionNodeId).toBe(results[1]!.revisionNodeId);
    const revisionId = results[0]!.revisionNodeId;
    const initial = await prisma.revisionNode.findUniqueOrThrow({ where: { id: revisionId } });
    expect(initial.revisionAt.getTime()).toBeGreaterThanOrEqual(beforeCreate);
    expect(initial.revisionAt.getTime()).toBeLessThanOrEqual(afterCreate);
    expect(initial.affectedSummary).toMatchObject({ revisionAt: initial.revisionAt.toISOString() });
    const afterFirstWrite = await mutationSideEffectCounts(taskId);
    await createRevision(actor(owner), { ...input, revisionAt: "2099-01-01T00:00:00Z" });
    expect(await mutationSideEffectCounts(taskId)).toEqual(afterFirstWrite);
    expect(await prisma.domainAuditEvent.findFirstOrThrow({
      where: { entityId: revisionId, action: "pm.revision.create" },
    })).toMatchObject({ after: { revisionAt: initial.revisionAt.toISOString() } });

    await rejectRevision(actor(admin), { revisionNodeId: revisionId, comment: "调整内容后重提" });
    const target = await prisma.taskPlanVersion.findUniqueOrThrow({
      where: { id: results[0]!.targetPlanVersionId! },
    });
    const resubmit = {
      revisionNodeId: revisionId,
      expectedTargetPlanUpdatedAt: target.updatedAt.toISOString(),
      reason: "调整后的修订名称",
      description: "调整后的修订详细内容",
      replacementMilestones: [],
      termination: input.termination,
    };
    const rejectedSnapshot = await mutationSideEffectCounts(taskId);
    const invalid = await expectServiceError(reviseRejectedRevision(actor(owner), {
      ...resubmit,
      revisionAt: "2000-01-01T00:00:00Z",
      termination: { ...input.termination, plannedAt: new Date(initial.revisionAt.getTime() - 1).toISOString() },
    }), "PLAN_CHRONOLOGY_INVALID");
    expect(invalid.fieldErrors?.["termination.plannedAt"]).toEqual([expect.stringContaining("请调整结束时间")]);
    expect(await mutationSideEffectCounts(taskId)).toEqual(rejectedSnapshot);
    expect(await prisma.taskPlanVersion.findUniqueOrThrow({ where: { id: target.id } })).toEqual(target);

    await withFixedServerClock(new Date(afterCreate + 86_400_000).toISOString(), () =>
      reviseRejectedRevision(actor(owner), { ...resubmit, revisionAt: "2099-01-01T00:00:00Z" }),
    );
    expect(await prisma.revisionNode.findUniqueOrThrow({ where: { id: revisionId } })).toMatchObject({
      revisionAt: initial.revisionAt,
      reviewRound: 2,
      status: "PENDING_APPROVAL",
      reason: resubmit.reason,
    });
    expect(await prisma.domainAuditEvent.findFirstOrThrow({
      where: { entityId: revisionId, action: "pm.revision.resubmit" },
    })).toMatchObject({
      before: { revisionAt: initial.revisionAt.toISOString() },
      after: { revisionAt: initial.revisionAt.toISOString(), reviewRound: 2 },
    });
    for (const round of [1, 2]) {
      expect(await prisma.notificationOutbox.count({
        where: { eventKey: `pm:revision:pending_review:${revisionId}:round:${round}:feishu` },
      })).toBe(1);
    }
    await approveRevision(actor(admin), { revisionNodeId: revisionId, expectedReviewRound: 2, comment: "通过" });
    expect(await prisma.revisionNode.findUniqueOrThrow({ where: { id: revisionId } })).toMatchObject({
      revisionAt: initial.revisionAt,
      status: "EFFECTIVE",
    });
  });

  test("Revision creation rejects an expired Terminal or future Start without writing records or notifications", async () => {
    const { owner, taskId, input } = await createCurrentTimeFixture();
    const before = await mutationSideEffectCounts(taskId);
    const failure = await expectServiceError(createRevision(actor(owner), {
      ...input,
      revisionAt: new Date(Date.now() - 86_400_000).toISOString(),
      termination: { ...input.termination, plannedAt: new Date(Date.now() - 60_000).toISOString() },
    }), "PLAN_CHRONOLOGY_INVALID");
    expect(failure.fieldErrors?.["termination.plannedAt"]).toEqual([expect.stringContaining("请调整结束时间")]);
    expect(await mutationSideEffectCounts(taskId)).toEqual(before);
    await prisma.taskPlanVersion.update({
      where: { id: input.basePlanVersionId },
      data: { plannedStartAt: new Date(Date.now() + 86_400_000) },
    });
    const futureStart = await mutationSideEffectCounts(taskId);
    await expectServiceError(createRevision(actor(owner), input), "PLAN_CHRONOLOGY_INVALID");
    expect(await mutationSideEffectCounts(taskId)).toEqual(futureStart);
    expect(await prisma.revisionNode.count({ where: { node: { taskId } } })).toBe(0);
  });

  test("Revision replays legacy creation hashes using the persisted time and still rejects changed content", async () => {
    const { owner, taskId, input } = await createCurrentTimeFixture();
    const created = await createRevision(actor(owner), input);
    const revision = await prisma.revisionNode.findUniqueOrThrow({ where: { id: created.revisionNodeId } });
    await prisma.taskPlanVersion.update({
      where: { id: created.targetPlanVersionId! },
      data: {
        creationRequestHash: hashLifecycleRequest("revision.create", {
          ...createRevisionInputSchema.parse(input),
          revisionAt: revision.revisionAt,
        }),
      },
    });
    const beforeReplay = await mutationSideEffectCounts(taskId);
    expect(await createRevision(actor(owner), { ...input, revisionAt: "2099-01-01T00:00:00Z" }))
      .toMatchObject({ created: false, revisionNodeId: created.revisionNodeId });
    await expectServiceError(createRevision(actor(owner), { ...input, reason: "不同内容" }), "STATE_CONFLICT");
    expect(await mutationSideEffectCounts(taskId)).toEqual(beforeReplay);
    expect(await prisma.revisionNode.findUniqueOrThrow({ where: { id: created.revisionNodeId } })).toEqual(revision);
  });

  test("Revision marker accepts Start and Candidate Terminal equality boundaries", async () => {
      const admin = await createAccountPerson("S2 Revision Boundary Admin");
      const owner = await createAccountPerson("S2 Revision Boundary Owner");
      const reviewer = await createAccountPerson("S2 Revision Boundary Reviewer");
      await grantRole(admin.account.id, "PROJECT_ADMINISTRATOR");
      const fixture = await createDraft({ creator: admin, owner, reviewer });
      await activateTask(actor(owner), {
        taskId: fixture.taskId,
        expectedLockVersion: 0,
      });
      const task = await currentTask(fixture.taskId);
      const current = await currentPlan(fixture.taskId);

      const atStart = await withFixedServerClock(iso(2026, 8, 1), () => createRevision(actor(owner), {
        taskId: fixture.taskId,
        basePlanVersionId: current.id,
        baseTaskLockVersion: task.lockVersion,
        reason: "Revision 等于 Start",
        description: "Revision 等于 Start",
        replacementMilestones: [milestoneInput("Start 边界后计划", 4)],
        termination: terminationInput(8),
        idempotencyKey: `s2-revision-at-start-${randomUUID()}`,
      }));
      expect(atStart.status).toBe("PENDING_APPROVAL");
      await cancelRevision(actor(owner), {
        revisionNodeId: atStart.revisionNodeId,
        comment: "验证下一个等值边界",
      });

      const atTerminal = await withFixedServerClock(iso(2026, 8, 8), () => createRevision(actor(owner), {
        taskId: fixture.taskId,
        basePlanVersionId: current.id,
        baseTaskLockVersion: task.lockVersion,
        reason: "Revision 等于 Candidate Terminal",
        description: "Revision 等于 Candidate Terminal",
        replacementMilestones: [milestoneInput("Terminal 边界前计划", 4)],
        termination: terminationInput(8),
        idempotencyKey: `s2-revision-at-terminal-${randomUUID()}`,
      }));
      expect(atTerminal.status).toBe("PENDING_APPROVAL");
    });
});

async function createCurrentTimeFixture() {
  const admin = await createAccountPerson("Revision Time Admin");
  const owner = await createAccountPerson("Revision Time Owner");
  await grantRole(admin.account.id, "PROJECT_ADMINISTRATOR");
  const now = Date.now();
  const termination = { ...terminationInput(8), plannedAt: new Date(now + 7 * 86_400_000).toISOString() };
  const draft = await createTaskDraft(actor(admin), {
    ...taskDraftInput({ ownerPersonId: owner.person.id, reviewerPersonId: admin.person.id }),
    plannedStartAt: new Date(now - 7 * 86_400_000).toISOString(),
    milestones: [],
    termination,
  });
  const task = await activateTask(actor(owner), { taskId: draft.taskId, expectedLockVersion: 0 });
  return {
    owner,
    admin,
    taskId: draft.taskId,
    input: {
      taskId: draft.taskId,
      basePlanVersionId: task.currentPlanVersionId,
      baseTaskLockVersion: task.lockVersion,
      reason: "首次发起的修订",
      description: "服务器记录发起时间",
      replacementMilestones: [],
      termination,
      idempotencyKey: `revision-time-${randomUUID()}`,
    },
  };
}
