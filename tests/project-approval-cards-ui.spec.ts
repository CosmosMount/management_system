// @playwright-project ui
import { expect, test } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { createRevision, rejectRevision, reviseRejectedRevision } from "../lib/project-management/application/lifecycle-service";
import { projectManagementNotificationPayloadSchema } from "../lib/project-management/notifications/contract";
import { createEarlyCompletionFixture } from "./helpers/early-completion-fixtures";
import { actor } from "./helpers/project-management-plan-mutation-fixtures";
import { expectHealthyPage, loginAsTestUser } from "./helpers/functional-fixtures";

for (const viewport of [{ width: 1440, height: 1000 }, { width: 393, height: 851 }]) {
  test(`web approves revision round 2 and closes its robot card at ${viewport.width}px`, async ({ page, context, baseURL }) => {
    const fixture = await createEarlyCompletionFixture();
    const created = await createRevision(actor(fixture.owner), fixture.revisionInput);
    await rejectRevision(actor(fixture.admin), { revisionNodeId: created.revisionNodeId, comment: "补充说明" });
    const rejected = await prisma.revisionNode.findUniqueOrThrow({ where: { id: created.revisionNodeId }, include: { targetPlanVersion: true } });
    await reviseRejectedRevision(actor(fixture.owner), {
      ...fixture.revisionInput, revisionNodeId: created.revisionNodeId,
      expectedTargetPlanUpdatedAt: rejected.targetPlanVersion!.updatedAt.toISOString(),
    });
    const outbox = await prisma.notificationOutbox.findUniqueOrThrow({ where: { eventKey: `pm:revision:pending_review:${created.revisionNodeId}:round:2:feishu` } });
    const payload = projectManagementNotificationPayloadSchema.parse(JSON.parse(outbox.payload));
    // Persist a synthetic sent card; browser tests must never call Feishu.
    const card = await prisma.projectApprovalCard.create({ data: {
      outboxId: outbox.id, recipientAccountId: fixture.admin.account.id, recipientOpenId: fixture.admin.openId,
      botKind: "approval", kind: "REVISION", approvalId: created.revisionNodeId, reviewRound: 2,
      taskId: fixture.taskId, snapshot: payload.approval!.snapshot, sentAt: new Date(),
    } });
    const frozen = payload.approval!.snapshot.timeline;
    expect(frozen?.before.nodes.some((node) => node.completedAt)).toBe(true);
    expect(frozen?.after.nodes.some((node) => node.kind === "REVISION")).toBe(true);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize(viewport);
    await loginAsTestUser(context, baseURL!, { openId: fixture.admin.openId, name: fixture.admin.person.displayName });
    await page.goto(`/progress/tasks/${fixture.taskId}`);
    await expect(page.getByTestId("task-workbench-v2")).toBeVisible();
    const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "当前计划修订候选", exact: true }) });
    await expect(panel).toContainText("第 2 轮");
    await expectHealthyPage(page);
    await panel.getByRole("textbox").fill("网页批准第二轮计划");
    await panel.getByRole("button", { name: "批准", exact: true }).click();
    await expect.poll(async () => (await prisma.revisionNode.findUniqueOrThrow({ where: { id: created.revisionNodeId } })).status).toBe("EFFECTIVE");
    expect(await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: card.id } })).toMatchObject({ result: { status: "APPROVED", comment: "网页批准第二轮计划" } });
    expect((await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: card.id } })).snapshot).toEqual(payload.approval!.snapshot);
    expect(await prisma.notificationOutbox.count({ where: { channel: "project-management-card-sync", payload: { contains: card.id } } })).toBe(1);
    expect(await prisma.domainAuditEvent.findFirstOrThrow({ where: { entityId: created.revisionNodeId, action: "pm.revision.apply" } })).toMatchObject({ source: "WEB" });
    await expect(page.getByRole("heading", { name: "当前计划修订候选", exact: true })).toHaveCount(0);
    await expectHealthyPage(page);
    expect(errors).toEqual([]);
  });
}
