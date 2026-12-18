// @playwright-project ui
import { expect, test } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { approveRevision } from "../lib/project-management/application/lifecycle-service";
import { isoToShanghaiDateTimeLocal } from "../lib/project-management/date-time";
import { createEarlyCompletionFixture } from "./helpers/early-completion-fixtures";
import { actor } from "./helpers/project-management-plan-mutation-fixtures";
import { expectHealthyPage, loginAsTestUser } from "./helpers/functional-fixtures";

test("early completed B moves on task and project timelines and permits an earlier suffix through Revision Composer", async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  const fixture = await createEarlyCompletionFixture();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await loginAsTestUser(context, baseURL!, { openId: fixture.owner.openId, name: fixture.owner.person.displayName });
  await page.goto(`/progress/tasks/${fixture.taskId}?focus=${fixture.milestoneB.nodeId}`);
  await expect(page.getByTestId("task-workbench-v2")).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get("center")).toBe(fixture.completedAt);
  await expect(page.locator("#task-selected-node-detail")).toContainText("实际完成");
  await expect(page.locator("#task-selected-node-detail")).toContainText("计划完成");
  await expectHealthyPage(page);

  await page.goto(`/progress/projects/${fixture.project.id}?focus=${fixture.milestoneB.nodeId}`);
  await expect(page.getByTestId(`milestone-marker-project-node:${fixture.milestoneB.nodeId}`)).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get("center")).toBe(fixture.completedAt);
  await expectHealthyPage(page);

  await page.goto(`/progress/tasks/${fixture.taskId}/revisions/new`);
  const inspector = page.getByTestId("task-composer-inspector");
  await inspector.getByLabel("Revision 名称").fill("提前完成后的计划修订");
  await inspector.getByLabel("Revision 详细内容").fill("B 已提前验收，将 C 和结束节点提前，保留原计划用于追溯。");
  const navigator = page.getByTestId("task-plan-node-navigator");
  await navigator.getByRole("button", { name: /B 提前完成/ }).click();
  await expect(inspector.getByLabel("预期完成时间")).toHaveValue(isoToShanghaiDateTimeLocal(fixture.milestoneB.node.milestone!.expectedCompletedAt));
  await expect(inspector.getByLabel("预期完成时间")).toHaveAttribute("readonly", "");
  await expect(page.getByTestId("composer-milestone-completed-at")).not.toContainText("未记录");
  await navigator.getByRole("button", { name: /C 后续节点/ }).click();
  await inspector.getByLabel("预期完成时间").fill(isoToShanghaiDateTimeLocal(fixture.revisionInput.replacementMilestones[0]!.expectedCompletedAt));
  await navigator.getByRole("button", { name: /Terminal/ }).click();
  await inspector.getByLabel("预期完成时间").fill(isoToShanghaiDateTimeLocal(fixture.revisionInput.termination.plannedAt));
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 393, height: 851 }, { width: 360, height: 851 }]) {
    await page.setViewportSize(viewport);
    await navigator.getByRole("button", { name: /B 提前完成/ }).click();
    await expect(page.getByTestId("composer-milestone-completed-at")).not.toContainText("未记录");
    await expectHealthyPage(page);
    await expect(inspector.getByRole("alert")).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: testInfo.outputPath(`early-completion-${viewport.width}.png`), fullPage: true, animations: "disabled" });
  }
  await page.getByRole("button", { name: "创建并送审", exact: true }).first().click();
  await expect(page.getByTestId("task-workbench-v2")).toBeVisible();
  const revision = await prisma.revisionNode.findFirstOrThrow({ where: { node: { taskId: fixture.taskId } } });
  expect(revision.status).toBe("PENDING_APPROVAL");
  await page.getByTestId("task-plan-node-navigator").getByRole("button", { name: /B 提前完成/ }).click();
  await expect(page.getByTestId(`milestone-marker-revision-candidate:${revision.id}:${fixture.milestoneB.nodeId}`)).toBeVisible();
  await approveRevision(actor(fixture.admin), { revisionNodeId: revision.id, comment: "通过" });
  await page.reload();
  await expectHealthyPage(page);
  expect((await prisma.task.findUniqueOrThrow({ where: { id: fixture.taskId } })).currentPlanVersionId).not.toBe(fixture.basePlan.id);
  expect(errors).toEqual([]);
});
