// @playwright-project ui
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { UserRoleType } from "@prisma/client";
import { handleFeishuCardAction } from "../lib/feishu-card-action-handler";
import { buildStageAwareProcurementCard } from "../lib/feishu-procurement-card-sync";
import { approveProcurementByOpenId } from "../lib/procurement-approve-by-open-id";
import { collectReminderRecipientOpenIds } from "../lib/procurement-reminder-recipients";
import { assertCanRejectCurrentPurchaseTx, createPurchaseApprovalSnapshotTx } from "../lib/purchase-approval";
import {
  enqueueOrderNotificationTx,
  orderNotificationEventKey,
} from "../lib/notification-producers/procurement";
import { prisma } from "../lib/prisma";
import { resolveFeishuIdentityForUser } from "../lib/project-management/identity";
import {
  expectHealthyPage,
  formatPrismaError,
  loginAsAdminUser,
  loginAsNormalUser,
  loginAsTestUser,
  prepareFunctionalFixtures,
  resolveNormalAuthMaterial,
  type FunctionalFixtureIds,
} from "./helpers/functional-fixtures";

test.describe.configure({ mode: "serial" });

let fixtures: FunctionalFixtureIds;
let normalAuth: Awaited<ReturnType<typeof resolveNormalAuthMaterial>>;
let managementApprover: { accountId: string; openId: string; name: string };

test.beforeAll(async () => {
  normalAuth = await resolveNormalAuthMaterial();
  try {
    fixtures = await prepareFunctionalFixtures(normalAuth);
    const openId = `ou_pw_management_${Date.now()}`;
    const name = "PW采购管理审批人";
    const identity = await resolveFeishuIdentityForUser({ openId, name });
    managementApprover = { accountId: identity.account.id, openId, name };
    await prisma.user.update({ where: { openId }, data: { signaturePath: "/uploads/playwright/signature-admin.png" } });
    await prisma.userRole.create({ data: { accountId: identity.account.id, openId, role: "TEAM_CAPTAIN" } });
    await prisma.purchaseApproval.createMany({ data: [fixtures.reviewOrderId, fixtures.managementRejectOrderId].map((orderId) => ({
      orderId, round: 1, approverId: identity.account.id, approverName: name, techGroups: "", kind: "MANAGEMENT" as const,
    })) });
  } catch (error) {
    throw new Error(`Playwright fixture 准备失败：${formatPrismaError(error)}`);
  }
});

test.afterAll(async () => {
  if (managementApprover) await prisma.userRole.updateMany({ where: { accountId: managementApprover.accountId, role: "TEAM_CAPTAIN" }, data: { revokedAt: new Date() } });
});

test("采购管理审核和老师审核能通过 UI 推进状态", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  test.slow();
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await loginAsAdminUser(context, baseURL);
  await expectPurchaseApprovalButtons(page, fixtures.reviewOrderId, "技术组组长通过", testInfo);
  await expect(page.getByText("PW全功能-审核物料")).toBeVisible();

  await page.getByRole("button", { name: "技术组组长通过", exact: true }).click();
  await expect(page.getByText("采购审批已通过，等待另一类审批人", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "技术组组长通过", exact: true })).toHaveCount(0);

  await expect.poll(async () => (await prisma.purchaseApproval.findFirstOrThrow({
    where: { orderId: fixtures.reviewOrderId, kind: "TECH_GROUP_LEADER" },
  })).approvedAt).not.toBeNull();
  expect((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: fixtures.reviewOrderId } })).status).toBe("MANAGEMENT_REVIEW");
  await loginAsTestUser(context, baseURL, managementApprover);
  await expectPurchaseApprovalButtons(page, fixtures.reviewOrderId, "管理通过", testInfo);
  await page.getByRole("button", { name: "管理通过", exact: true }).click();
  await expect(page.getByText("技术组组长及管理审批均已通过，已提交指导老师审批", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(技术组组长|管理)通过$/ })).toHaveCount(0);

  await expect
    .poll(async () => {
      const order = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: fixtures.reviewOrderId },
        select: {
          status: true,
          teamApproved: true,
          techGroupApproved: true,
          teamApproverAccountId: true,
          teamApproverOpenId: true,
          techGroupApproverAccountId: true,
          techGroupApproverOpenId: true,
        },
      });
      return order;
    })
    .toMatchObject({
      status: "TEACHER_REVIEW",
      teamApproved: true,
      techGroupApproved: true,
      teamApproverAccountId: managementApprover.accountId,
      teamApproverOpenId: managementApprover.openId,
      techGroupApproverAccountId: expect.any(String),
      techGroupApproverOpenId: fixtures.adminOpenId,
    });

  await loginAsAdminUser(context, baseURL);
  await page.goto(`/procurement/${fixtures.reviewOrderId}`, { waitUntil: "networkidle" });
  await expect(page.getByText("老师审核")).toBeVisible();
  await page.getByRole("button", { name: "指导老师通过" }).click();

  await expect
    .poll(async () => {
      const order = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: fixtures.reviewOrderId },
        select: { status: true },
      });
      return order.status;
    })
    .toBe("PURCHASE_APPROVED");
  await context.clearCookies();
  await loginAsNormalUser(context, baseURL, normalAuth);
  await page.goto(`/procurement/${fixtures.reviewOrderId}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "发起报销" }).click();
  await page.getByRole("combobox", { name: "报销员", exact: true }).fill(normalAuth.name);
  await page.getByRole("option", { name: `${normalAuth.name}（自己）`, exact: true }).click();
  await page.getByRole("button", { name: "确认发起报销", exact: true }).click();
  await expect.poll(async () => (await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: fixtures.reviewOrderId } })).status)
    .toBe("PENDING_APPLICANT_DOCS");
  await expectHealthyPage(page);
  expect(browserErrors).toEqual([]);
});

async function expectPurchaseApprovalButtons(
  page: Page,
  orderId: string,
  label: "技术组组长通过" | "管理通过",
  testInfo: TestInfo,
) {
  const otherLabel = label === "管理通过" ? "技术组组长通过" : "管理通过";
  for (const width of [1440, 393, 360]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 851 });
    await page.goto("/procurement/list", { waitUntil: "networkidle" });
    const row = page.getByTestId(`procurement-order-${orderId}`);
    await expect(row.getByRole("button", { name: label, exact: true })).toBeVisible();
    await expect(row.getByRole("button", { name: otherLabel, exact: true })).toHaveCount(0);
    await expectHealthyPage(page);
    await page.screenshot({ path: testInfo.outputPath(`approval-list-${label}-${width}.png`), animations: "disabled" });

    await row.getByRole("link", { name: /^PW/ }).click();
    await expect(page).toHaveURL(new RegExp(`/procurement/${orderId}$`));
    const commandBar = page.getByTestId("procurement-command-bar");
    await expect(commandBar.getByRole("button", { name: label, exact: true })).toBeVisible();
    await expect(commandBar.getByRole("button", { name: otherLabel, exact: true })).toHaveCount(0);
    await expectHealthyPage(page);
    await page.screenshot({ path: testInfo.outputPath(`approval-detail-${label}-${width}.png`), animations: "disabled" });
  }
}

test("采购管理审核部分通过不刷新审批轮次时间", async () => {
  const teamOnlyOpenId = `ou_pw_team_only_${Date.now()}`;
  const identity = await resolveFeishuIdentityForUser({
    openId: teamOnlyOpenId,
    name: "PW车组审批人",
  });
  await prisma.user.upsert({
    where: { openId: teamOnlyOpenId },
    update: {
      accountId: identity.account.id,
      name: "PW车组审批人",
      signaturePath: "/uploads/playwright/signature-admin.png",
    },
    create: {
      accountId: identity.account.id,
      openId: teamOnlyOpenId,
      name: "PW车组审批人",
      signaturePath: "/uploads/playwright/signature-admin.png",
    },
  });
  await prisma.userRole.create({
    data: {
      accountId: identity.account.id,
      openId: teamOnlyOpenId,
      role: UserRoleType.TEAM_CAPTAIN,
    },
  });

  const order = await createProcurementOrderForNormalUser({
    orderNo: `PW-FULL-MGMT-PARTIAL-${Date.now()}`,
    itemName: `PW全功能-管理审核部分通过-${Date.now()}`,
    totalPrice: 166,
    status: "MANAGEMENT_REVIEW",
  });
  expect(await prisma.purchaseApproval.findMany({ where: { orderId: order.id, round: 1 }, select: { approverId: true, kind: true } })).toEqual(expect.arrayContaining([
    { approverId: identity.account.id, kind: "MANAGEMENT" },
    { approverId: managementApprover.accountId, kind: "MANAGEMENT" },
  ]));
  await expect(prisma.purchaseApproval.count({ where: { orderId: order.id, round: 1, kind: "TECH_GROUP_LEADER" } })).resolves.toBeGreaterThan(0);
  const applicant = await prisma.user.findUniqueOrThrow({ where: { openId: normalAuth.openId } });
  const lateRole = await prisma.userRole.create({
    data: { accountId: applicant.accountId, openId: normalAuth.openId, role: UserRoleType.TECH_GROUP_ADMIN, techGroup: "电控" },
  });
  try {
    const pendingRecipients = await collectReminderRecipientOpenIds(order);
    expect(pendingRecipients).toContain(teamOnlyOpenId);
    expect(pendingRecipients).toContain(fixtures.adminOpenId);
    expect(pendingRecipients).not.toContain(normalAuth.openId);
    await expect(prisma.$transaction((tx) =>
      assertCanRejectCurrentPurchaseTx(tx, order.id, normalAuth.openId),
    )).rejects.toThrow("无驳回权限");
  } finally {
    await prisma.userRole.delete({ where: { id: lateRole.id } });
  }
  const originalStatusEnteredAt = new Date("2026-06-29T08:00:00.000Z");
  await prisma.purchaseOrder.update({
    where: { id: order.id },
    data: { statusEnteredAt: originalStatusEnteredAt },
  });
  const original = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id: order.id },
    include: { items: true },
  });
  const managementReviewKey = orderNotificationEventKey(original);

  await prisma.$transaction((tx) =>
    enqueueOrderNotificationTx(tx, managementReviewKey, {
      id: original.id,
      orderNo: original.orderNo,
      initiatorName: original.initiatorName,
      totalPrice: original.totalPrice,
      status: original.status,
      team: original.team,
      techGroup: original.techGroup,
      items: [],
    }),
  );

  await approveProcurementByOpenId(teamOnlyOpenId, order.id);

  const partiallyApproved = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id: order.id },
    include: { items: true },
  });
  expect(partiallyApproved).toMatchObject({
    status: "MANAGEMENT_REVIEW",
    teamApproved: false,
    techGroupApproved: false,
    teamApproverAccountId: null,
    teamApproverOpenId: null,
  });
  await expect(prisma.purchaseApproval.findFirstOrThrow({
    where: { orderId: order.id, approverId: identity.account.id },
    select: { approvedAt: true },
  })).resolves.toMatchObject({ approvedAt: expect.any(Date) });
  const remainingRecipients = await collectReminderRecipientOpenIds(partiallyApproved);
  expect(remainingRecipients).not.toContain(teamOnlyOpenId);
  expect(remainingRecipients).not.toContain(managementApprover.openId);
  expect(remainingRecipients).toContain(fixtures.adminOpenId);
  expect(partiallyApproved.statusEnteredAt.toISOString()).toBe(
    original.statusEnteredAt.toISOString(),
  );

  await prisma.$transaction((tx) =>
    enqueueOrderNotificationTx(
      tx,
      orderNotificationEventKey(partiallyApproved),
      {
        id: partiallyApproved.id,
        orderNo: partiallyApproved.orderNo,
        initiatorName: partiallyApproved.initiatorName,
        totalPrice: partiallyApproved.totalPrice,
        status: partiallyApproved.status,
        team: partiallyApproved.team,
        techGroup: partiallyApproved.techGroup,
        items: [],
      },
    ),
  );
  await expect(
    prisma.notificationOutbox.count({ where: { eventKey: managementReviewKey } }),
  ).resolves.toBe(1);

  const finalApprovals = await Promise.allSettled([
    approveProcurementByOpenId(fixtures.adminOpenId, order.id),
    approveProcurementByOpenId(fixtures.adminOpenId, order.id),
  ]);
  expect(finalApprovals.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(finalApprovals.filter((result) => result.status === "rejected")).toHaveLength(1);
  const advanced = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id: order.id },
  });
  expect(advanced.status).toBe("TEACHER_REVIEW");
  expect(advanced.statusEnteredAt.getTime()).toBeGreaterThan(
    original.statusEnteredAt.getTime(),
  );
  const teacherReviewKey = orderNotificationEventKey(advanced);
  await expect(
    prisma.notificationOutbox.count({ where: { eventKey: teacherReviewKey } }),
  ).resolves.toBe(1);
  await prisma.userRole.deleteMany({ where: { accountId: identity.account.id, role: UserRoleType.TEAM_CAPTAIN } });
});

test("采购草稿可从详情页直接提交到管理审核", async ({
  page,
  context,
  baseURL,
}) => {
  await loginAsNormalUser(context, baseURL, normalAuth);
  await page.goto(`/procurement/${fixtures.draftOrderId}`, {
    waitUntil: "networkidle",
  });
  await expect(page.getByText("PW全功能-草稿物料")).toBeVisible();
  await page.getByRole("button", { name: "提交申请" }).click();

  await expect
    .poll(async () => {
      const order = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: fixtures.draftOrderId },
        select: { status: true },
      });
      return order.status;
    })
    .toBe("MANAGEMENT_REVIEW");
  await expectHealthyPage(page);
});

test("采购申请可从新建页直接提交到管理审核", { tag: "@smoke" }, async ({
  page,
  context,
  baseURL,
}) => {
  await loginAsNormalUser(context, baseURL, normalAuth);
  const itemName = `PW全功能-直接提交物料-${Date.now()}`;
  await page.goto("/procurement/new", { waitUntil: "networkidle" });
  await fillNewProcurementApplication(page, itemName, "138");
  await page.getByRole("button", { name: "提交申请" }).click();

  await expect
    .poll(async () => {
      const order = await prisma.purchaseOrder.findFirst({
        where: { items: { some: { name: itemName } } },
        select: { id: true, status: true, totalPrice: true },
      });
      return order
        ? {
            status: order.status,
            totalPrice: order.totalPrice,
          }
        : null;
    })
    .toEqual({ status: "MANAGEMENT_REVIEW", totalPrice: 138 });
  await expectHealthyPage(page);
});

test("采购草稿从列表进入编辑后可再次保存草稿并提交", async ({
  page,
  context,
  baseURL,
}) => {
  await loginAsNormalUser(context, baseURL, normalAuth);
  const draftItemName = `PW全功能-新建草稿物料-${Date.now()}`;
  const editedItemName = `PW全功能-编辑草稿物料-${Date.now()}`;
  await page.goto("/procurement/new", { waitUntil: "networkidle" });
  await fillNewProcurementApplication(page, draftItemName, "88");
  await page.getByRole("button", { name: "保存草稿" }).click();

  await expect
    .poll(async () => {
      const order = await prisma.purchaseOrder.findFirst({
        where: { items: { some: { name: draftItemName } } },
        select: { id: true, status: true },
      });
      return order ?? null;
    })
    .toMatchObject({ status: "DRAFT" });
  const draft = await prisma.purchaseOrder.findFirstOrThrow({
    where: { items: { some: { name: draftItemName } } },
    select: { id: true, orderNo: true },
  });

  await page.goto("/procurement/list", { waitUntil: "networkidle" });
  await expect(page.getByRole("link", { name: draft.orderNo })).toBeVisible();
  await page.getByRole("link", { name: draft.orderNo }).click();
  await expect(page).toHaveURL(new RegExp(`/procurement/${draft.id}$`));
  await page.getByRole("link", { name: "继续编辑" }).click();
  await expect(page).toHaveURL(new RegExp(`/procurement/${draft.id}/edit$`));
  await fillProcurementItemFields(page, editedItemName, "99");
  await page.getByRole("button", { name: "保存草稿" }).click();

  await expect
    .poll(async () => {
      const order = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: draft.id },
        include: { items: { select: { name: true } } },
      });
      return {
        status: order.status,
        totalPrice: order.totalPrice,
        itemName: order.items[0]?.name ?? "",
      };
    })
    .toEqual({
      status: "DRAFT",
      totalPrice: 99,
      itemName: editedItemName,
    });

  await page.goto(`/procurement/${draft.id}/edit`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "提交申请" }).click();
  await expect
    .poll(async () => {
      const order = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: draft.id },
        select: { status: true, totalPrice: true },
      });
      return order;
    })
    .toEqual({ status: "MANAGEMENT_REVIEW", totalPrice: 99 });
  await expectHealthyPage(page);
});

for (const status of ["PURCHASE_APPROVED", "PENDING_APPLICANT_DOCS"] as const) {
  test(`采购人可在 ${status} 撤回并编辑原单，重提后重新审批`, async ({ page, context, baseURL }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await loginAsNormalUser(context, baseURL, normalAuth);
    const fromList = status === "PURCHASE_APPROVED";
    await page.setViewportSize(fromList ? { width: 1440, height: 1000 } : { width: 393, height: 851 });
    const itemName = `PW撤回-${status}`;
    const original = await createProcurementOrderForNormalUser({
      orderNo: `PW-WITHDRAW-${Date.now()}`, itemName, totalPrice: 256, status: "MANAGEMENT_REVIEW",
    });
    const where = { id: original.id };
    const approvedAt = new Date();
    await prisma.purchaseApproval.updateMany({ where: { orderId: original.id }, data: { approvedAt } });
    const order = await prisma.purchaseOrder.update({
      where,
      data: {
        status, teamApproved: true, techGroupApproved: true, purchaseApprovedAt: approvedAt,
        teamApproverAccountId: managementApprover.accountId, teamApproverOpenId: managementApprover.openId,
        lastReminderAt: approvedAt,
        ...(!fromList && { reimbursementStartedAt: approvedAt, reimbursementAccountId: managementApprover.accountId }),
      },
      include: { items: true },
    });
    await page.goto(fromList ? `/procurement/list?status=${status}` : `/procurement/${order.id}`);
    const scope = fromList ? page.getByTestId(`procurement-order-${order.id}`) : page;
    const withdraw = scope.getByRole("button", { name: "撤回并编辑", exact: true });
    await expect(withdraw).toBeVisible();
    await withdraw.click();
    const dialog = page.getByRole("dialog", { name: "确认撤回并编辑？" });
    await expect(dialog).toBeVisible();
    await expectHealthyPage(page);
    await dialog.getByRole("button", { name: "取消" }).click();
    await expect(dialog).toBeHidden();
    expect((await prisma.purchaseOrder.findUniqueOrThrow({ where })).status).toBe(status);
    await page.setViewportSize({ width: 360, height: 851 });
    await withdraw.click();
    await expectHealthyPage(page);
    await dialog.getByRole("button", { name: "确认撤回并编辑" }).click();
    await expect(page).toHaveURL(new RegExp(`/procurement/${order.id}/edit$`));
    await expect(page.getByLabel("物品名称")).toHaveValue(itemName);
    await expectHealthyPage(page);
    const draft = await prisma.purchaseOrder.findUniqueOrThrow({ where, include: { items: true, purchaseApprovals: true } });
    expect(draft).toMatchObject({
      status: "DRAFT", orderNo: order.orderNo, totalPrice: 256, items: order.items,
      purchaseApprovalRound: 1, teamApproved: false, techGroupApproved: false,
      teamApproverAccountId: null, teamApproverOpenId: null, purchaseApprovedAt: null,
      reimbursementStartedAt: null, reimbursementAccountId: null, lastReminderAt: null,
    });
    expect(draft.purchaseApprovals.length).toBeGreaterThan(0);
    expect(await prisma.domainAuditEvent.findMany({ where: { entityId: order.id, action: "procurement.order.withdrawn" } }))
      .toMatchObject([{ before: { status }, after: { status: "DRAFT" } }]);
    await page.getByLabel("物品名称").fill(`${itemName}-修改`);
    await page.getByRole("button", { name: "提交申请" }).click();
    await expect.poll(() => prisma.purchaseOrder.findUniqueOrThrow({ where, include: { items: true } }))
      .toMatchObject({ status: "MANAGEMENT_REVIEW", purchaseApprovalRound: 2, items: [{ name: `${itemName}-修改` }] });
    const approvals = await prisma.purchaseApproval.findMany({ where: { orderId: order.id } });
    expect(approvals.filter((entry) => entry.round === 1)).toEqual(expect.arrayContaining(draft.purchaseApprovals));
    expect(approvals.some((entry) => entry.round === 2 && !entry.approvedAt)).toBe(true);
    expect(errors).toEqual([]);
  });
}

test("采购人可在管理审核阶段修改清单并重新提交", async ({
  page,
  context,
  baseURL,
}) => {
  await loginAsNormalUser(context, baseURL, normalAuth);
  const editedItemName = `PW全功能-审核中改单物料-${Date.now()}`;
  const order = await createProcurementOrderForNormalUser({
    orderNo: `PW-FULL-WITHDRAW-${Date.now()}`,
    itemName: `PW全功能-待撤回修改物料-${Date.now()}`,
    totalPrice: 256,
    status: "MANAGEMENT_REVIEW",
  });

  await page.goto(`/procurement/${order.id}/edit?withdraw=1`, {
    waitUntil: "networkidle",
  });
  await expect(page).toHaveURL(new RegExp(`/procurement/${order.id}$`));
  await expect
    .poll(async () => {
      const latest = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: order.id },
        select: { status: true },
      });
      return latest.status;
    })
    .toBe("MANAGEMENT_REVIEW");

  await page.goto(`/procurement/${order.id}`, {
    waitUntil: "networkidle",
  });
  await page.getByRole("button", { name: "撤回并编辑", exact: true }).click();
  await page.getByRole("button", { name: "确认撤回并编辑" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/procurement/${order.id}/edit$`),
  );

  await expect
    .poll(async () => {
      const latest = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: order.id },
        select: { status: true },
      });
      return latest.status;
    })
    .toBe("DRAFT");

  await fillProcurementItemFields(page, editedItemName, "320");
  await page.getByRole("button", { name: "提交申请" }).click();

  await expect
    .poll(async () => {
      const latest = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: { select: { name: true } } },
      });
      return {
        status: latest.status,
        totalPrice: latest.totalPrice,
        itemName: latest.items[0]?.name ?? "",
      };
    })
    .toEqual({
      status: "MANAGEMENT_REVIEW",
      totalPrice: 320,
      itemName: editedItemName,
    });
  await expectHealthyPage(page);
  const current = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: order.id } });
  const operator = { open_id: managementApprover.openId };
  for (const value of [
    { action: "procurement_approve_management", orderId: order.id },
    { action: "procurement_approve_management", orderId: order.id, stageEnteredAt: order.statusEnteredAt.toISOString() },
    { action: "procurement_reject", orderId: order.id, stageEnteredAt: order.statusEnteredAt.toISOString() },
  ]) {
    const result = await handleFeishuCardAction({ operator, action: { value, input_value: "旧卡片退回" } });
    expect(JSON.stringify(result)).toContain("已失效");
  }
  const stageEnteredAt = current.statusEnteredAt.toISOString();
  expect(JSON.stringify(await buildStageAwareProcurementCard(order.id))).toContain(stageEnteredAt);
  await handleFeishuCardAction({ operator, action: { value: { action: "procurement_approve_management", orderId: order.id, stageEnteredAt } } });
  expect(await prisma.purchaseApproval.count({ where: { orderId: order.id, round: current.purchaseApprovalRound, approvedAt: { not: null } } })).toBe(1);
});

test("飞书采购卡片回调区分退回修改和终止采购", async () => {
  const returnReason = `PW全功能-飞书退回修改-${Date.now()}`;
  const terminateReason = `PW全功能-飞书终止采购-${Date.now()}`;
  const returnOrder = await createProcurementOrderForNormalUser({
    orderNo: `PW-FULL-CARD-RETURN-${Date.now()}`,
    itemName: `PW全功能-飞书退回物料-${Date.now()}`,
    totalPrice: 188,
    status: "MANAGEMENT_REVIEW",
  });
  const terminateOrder = await createProcurementOrderForNormalUser({
    orderNo: `PW-FULL-CARD-TERMINATE-${Date.now()}`,
    itemName: `PW全功能-飞书终止物料-${Date.now()}`,
    totalPrice: 199,
    status: "MANAGEMENT_REVIEW",
  });

  await handleFeishuCardAction({
    operator: { open_id: fixtures.adminOpenId, name: "Playwright 管理员" },
    action: {
      value: {
        action: "procurement_reject_resubmit",
        orderId: returnOrder.id,
      },
      form_value: {
        Input_procurement_reject_reason: returnReason,
      },
    },
  });
  await handleFeishuCardAction({
    operator: { open_id: fixtures.adminOpenId, name: "Playwright 管理员" },
    action: {
      value: {
        action: "procurement_reject_terminate",
        orderId: terminateOrder.id,
      },
      form_value: {
        Input_procurement_reject_reason: terminateReason,
      },
    },
  });

  await expect
    .poll(async () => {
      const [returned, terminated, returnOutbox, terminateOutbox] =
        await Promise.all([
          prisma.purchaseOrder.findUniqueOrThrow({
            where: { id: returnOrder.id },
            select: { status: true, rejectionReason: true },
          }),
          prisma.purchaseOrder.findUniqueOrThrow({
            where: { id: terminateOrder.id },
            select: { status: true, rejectionReason: true },
          }),
          prisma.notificationOutbox.findFirst({
            where: {
              channel: "procurement",
              type: "procurement_return_draft",
              payload: { contains: returnOrder.id },
            },
            select: { id: true },
          }),
          prisma.notificationOutbox.findFirst({
            where: {
              channel: "procurement",
              type: "procurement_rejected",
              payload: { contains: terminateOrder.id },
            },
            select: { id: true },
          }),
        ]);
      return {
        returned,
        terminated,
        hasReturnOutbox: Boolean(returnOutbox),
        hasTerminateOutbox: Boolean(terminateOutbox),
      };
    })
    .toEqual({
      returned: {
        status: "DRAFT",
        rejectionReason: returnReason,
      },
      terminated: {
        status: "REJECTED",
        rejectionReason: terminateReason,
      },
      hasReturnOutbox: true,
      hasTerminateOutbox: true,
    });
});

test("飞书过期管理审核卡片不能推进老师审核", async () => {
  const order = await createProcurementOrderForNormalUser({
    orderNo: `PW-FULL-CARD-STALE-${Date.now()}`,
    itemName: `PW全功能-飞书过期卡片物料-${Date.now()}`,
    totalPrice: 211,
    status: "MANAGEMENT_REVIEW",
  });
  const payload = {
    operator: { open_id: fixtures.adminOpenId, name: "Playwright 管理员" },
    action: {
      value: {
        action: "procurement_approve_management",
        orderId: order.id,
      },
    },
  };

  await approveProcurementByOpenId(managementApprover.openId, order.id);
  await handleFeishuCardAction(payload);
  await expect
    .poll(async () => {
      const latest = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: order.id },
        select: { status: true },
      });
      return latest.status;
    })
    .toBe("TEACHER_REVIEW");

  const staleResult = await handleFeishuCardAction(payload);

  await expect
    .poll(async () => {
      const latest = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: order.id },
        select: { status: true },
      });
      return latest.status;
    })
    .toBe("TEACHER_REVIEW");
  expect(JSON.stringify(staleResult)).toContain("已失效");
});

test("独立审批机器人卡片回调用 union_id 映射系统审批人", async () => {
  const order = await createProcurementOrderForNormalUser({
    orderNo: `PW-FULL-CARD-UNION-${Date.now()}`,
    itemName: `PW全功能-审批机器人映射物料-${Date.now()}`,
    totalPrice: 233,
    status: "MANAGEMENT_REVIEW",
  });
  const unionId = `on_pw_admin_${Date.now()}`;
  await prisma.user.update({
    where: { openId: fixtures.adminOpenId },
    data: { unionId },
  });
  await approveProcurementByOpenId(managementApprover.openId, order.id);

  const result = await handleFeishuCardAction(
    {
      operator: {
        open_id: `ou_approval_scoped_${Date.now()}`,
        union_id: unionId,
        name: "Playwright 管理员",
      },
      action: {
        value: {
          action: "procurement_approve_management",
          orderId: order.id,
        },
      },
    },
    { botKind: "approval" },
  );

  expect(JSON.stringify(result)).toContain("已");
  await expect
    .poll(async () => {
      const latest = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: order.id },
        select: { status: true, techGroupApproverOpenId: true },
      });
      return latest;
    })
    .toEqual({
      status: "TEACHER_REVIEW",
      techGroupApproverOpenId: fixtures.adminOpenId,
    });
});

test("采购管理审核可终止驳回", async ({ page, context, baseURL }) => {
  await loginAsAdminUser(context, baseURL);
  const reason = `PW全功能-管理审核终止驳回-${Date.now()}`;
  await page.goto(`/procurement/${fixtures.managementRejectOrderId}`, {
    waitUntil: "networkidle",
  });
  await expect(page.getByText("PW全功能-管理驳回物料")).toBeVisible();
  await page.getByRole("button", { name: "驳回", exact: true }).click();
  await page.getByRole("button", { name: "终止采购" }).click();
  const rejectReason = page.getByPlaceholder("请填写具体原因，将通知相关人员");
  const confirmRejection = page.getByRole("button", { name: "确认终止" });
  await expect(rejectReason).not.toHaveAttribute("aria-invalid", "true");
  await confirmRejection.click();
  await expect(rejectReason).toHaveAttribute("aria-invalid", "true");
  await expect(rejectReason).toBeFocused();
  await expect(page.getByRole("alert").filter({ hasText: "请填写驳回说明" })).toBeVisible();
  await rejectReason.fill(reason);
  await expect(rejectReason).not.toHaveAttribute("aria-invalid", "true");
  await confirmRejection.click();

  await expect
    .poll(async () => {
      const order = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: fixtures.managementRejectOrderId },
        select: { status: true, rejectionReason: true, rejectedByName: true },
      });
      return order;
    })
    .toMatchObject({
      status: "REJECTED",
      rejectionReason: reason,
      rejectedByName: "Playwright 管理员",
    });
  await expectHealthyPage(page);
});

test("采购老师审核可终止驳回", async ({ page, context, baseURL }) => {
  await loginAsAdminUser(context, baseURL);
  const reason = `PW全功能-老师审核终止驳回-${Date.now()}`;
  await page.goto(`/procurement/${fixtures.teacherRejectOrderId}`, {
    waitUntil: "networkidle",
  });
  await expect(page.getByText("PW全功能-老师驳回物料")).toBeVisible();
  await page.getByRole("button", { name: "驳回", exact: true }).click();
  await page.getByRole("button", { name: "终止采购" }).click();
  await page.getByPlaceholder("请填写具体原因，将通知相关人员").fill(reason);
  await page.getByRole("button", { name: "确认终止" }).click();

  await expect
    .poll(async () => {
      const order = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: fixtures.teacherRejectOrderId },
        select: { status: true, rejectionReason: true, rejectedByName: true },
      });
      return order;
    })
    .toMatchObject({
      status: "REJECTED",
      rejectionReason: reason,
      rejectedByName: "Playwright 管理员",
    });
  await expectHealthyPage(page);
});

test("采购报销链路可上传凭证、财务截图并由申请人确认完成", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const item = await prisma.purchaseItem.findFirstOrThrow({
    where: { orderId: fixtures.reimbursementOrderId },
    select: { id: true },
  });

  await loginAsNormalUser(context, baseURL, normalAuth);
  await page.goto(`/procurement/${fixtures.reimbursementOrderId}`, {
    waitUntil: "networkidle",
  });
  await expect(page.getByText("PW-FULL-REIMBURSE")).toBeVisible();
  await expect(page.getByRole("button", { name: "撤回并编辑" })).toBeVisible();
  await page.getByRole("button", { name: "上传凭证" }).click();

  const applicantDialog = page.getByRole("dialog", { name: "上传报销凭证" });
  await expect(applicantDialog).toBeVisible();
  const invoiceInput = applicantDialog.locator('input[name="invoices"]');
  const photoInput = applicantDialog.locator(`input[name="photo-${item.id}"]`);
  const submitApplicantDocs = applicantDialog.getByRole("button", { name: "提交给报销员" });
  await expect(invoiceInput).not.toHaveAttribute("aria-invalid", "true");
  await expect(photoInput).not.toHaveAttribute("aria-invalid", "true");
  await submitApplicantDocs.click();
  await expect(invoiceInput).toHaveAttribute("aria-invalid", "true");
  await expect(photoInput).toHaveAttribute("aria-invalid", "true");
  await expect(photoInput).toBeFocused();
  await expect(applicantDialog.getByRole("alert").filter({ hasText: "请至少上传一张发票" })).toBeVisible();
  await invoiceInput.setInputFiles([pdfUpload("invoice.pdf")]);
  await photoInput.setInputFiles([pngUpload("photo.png")]);
  await expect(invoiceInput).not.toHaveAttribute("aria-invalid", "true");
  await expect(photoInput).not.toHaveAttribute("aria-invalid", "true");
  await submitApplicantDocs.click();

  await expect
    .poll(async () => {
      const [order, updatedItem] = await Promise.all([
        prisma.purchaseOrder.findUniqueOrThrow({
          where: { id: fixtures.reimbursementOrderId },
          select: {
            status: true,
            invoicePaths: true,
            invoicePath: true,
            listDocPath: true,
          },
        }),
        prisma.purchaseItem.findUniqueOrThrow({
          where: { id: item.id },
          select: { photoPath: true },
        }),
      ]);
      return {
        status: order.status,
        hasInvoiceList: order.invoicePaths !== "[]",
        hasLegacyInvoice: !!order.invoicePath,
        hasListDoc: !!order.listDocPath,
        hasPhoto: !!updatedItem.photoPath,
      };
    })
    .toEqual({
      status: "PENDING_FINANCE_REVIEW",
      hasInvoiceList: true,
      hasLegacyInvoice: true,
      hasListDoc: true,
      hasPhoto: true,
    });

  await expect(page.getByRole("button", { name: "撤回并编辑" })).toHaveCount(0);
  const uploadedOrder = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id: fixtures.reimbursementOrderId },
    select: { orderNo: true, invoicePath: true, listDocPath: true },
  });
  const uploadedPhoto = await prisma.purchaseItem.findUniqueOrThrow({
    where: { id: item.id }, select: { photoPath: true },
  });
  expect(uploadedOrder.invoicePath).toMatch(
    new RegExp(`/invoice-${uploadedOrder.orderNo}-001\\.pdf$`),
  );
  expect(uploadedOrder.listDocPath).toMatch(
    new RegExp(`/list-${uploadedOrder.orderNo}-001\\.docx$`),
  );
  expect(uploadedPhoto.photoPath).toMatch(
    new RegExp(`/item-photo-${uploadedOrder.orderNo}-001\\.png$`),
  );

  const adminContext = await browser.newContext();
  await loginAsAdminUser(adminContext, baseURL);
  const adminPage = await adminContext.newPage();
  try {
    await adminPage.goto(`/procurement/${fixtures.reimbursementOrderId}`, {
      waitUntil: "networkidle",
    });
    await adminPage.getByRole("button", { name: "上传截图" }).click();
    const financeDialog = adminPage.getByRole("dialog", { name: "报销截图" });
    await expect(financeDialog).toBeVisible();
    const screenshotInput = financeDialog.locator('input[name="screenshot"]');
    const submitScreenshot = financeDialog.getByRole("button", { name: "提交" });
    await expect(screenshotInput).not.toHaveAttribute("aria-invalid", "true");
    await submitScreenshot.click();
    await expect(screenshotInput).toHaveAttribute("aria-invalid", "true");
    await expect(screenshotInput).toBeFocused();
    await expect(financeDialog.getByRole("alert").filter({ hasText: "请选择报销截图或文件" })).toBeVisible();
    await screenshotInput.setInputFiles([pngUpload("screenshot.png")]);
    await expect(screenshotInput).not.toHaveAttribute("aria-invalid", "true");
    await submitScreenshot.click();
  } finally {
    await adminContext.close();
  }

  await expect
    .poll(async () => {
      const order = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: fixtures.reimbursementOrderId },
        select: { status: true, screenshotPath: true },
      });
      return {
        status: order.status,
        hasScreenshot: !!order.screenshotPath,
      };
    })
    .toEqual({
      status: "PENDING_APPLICANT_CONFIRM",
      hasScreenshot: true,
    });
  const screenshotOrder = await prisma.purchaseOrder.findUniqueOrThrow({
    where: { id: fixtures.reimbursementOrderId },
    select: { orderNo: true, screenshotPath: true },
  });
  expect(screenshotOrder.screenshotPath).toMatch(
    new RegExp(`/screenshot-${screenshotOrder.orderNo}-001\\.png$`),
  );

  await loginAsNormalUser(context, baseURL, normalAuth);
  await page.goto(`/procurement/${fixtures.reimbursementOrderId}`, {
    waitUntil: "networkidle",
  });
  await expect(page.getByRole("button", { name: "撤回并编辑" })).toHaveCount(0);
  await page.getByRole("button", { name: "确认收款" }).click();
  const confirmDialog = page.getByRole("dialog", { name: "确认收款" });
  await expect(confirmDialog).toBeVisible();
  await confirmDialog
    .getByRole("button", { name: "确认已收款，完成报销" })
    .click();

  await expect
    .poll(async () => {
      const [order, outboxCount] = await Promise.all([
        prisma.purchaseOrder.findUniqueOrThrow({
          where: { id: fixtures.reimbursementOrderId },
          select: { status: true },
        }),
        prisma.notificationOutbox.count({
          where: {
            channel: "procurement",
            type: "order",
            payload: { contains: fixtures.reimbursementOrderId },
          },
        }),
      ]);
      return { status: order.status, outboxCount };
    })
    .toEqual({ status: "COMPLETED", outboxCount: 3 });
  await expectHealthyPage(page);
});

test("反馈可由普通用户创建回复，并由管理员关闭", { tag: "@smoke" }, async ({
  page,
  context,
  baseURL,
}) => {
  await loginAsNormalUser(context, baseURL, normalAuth);
  const body = `PW全功能-新建反馈-${Date.now()}`;
  const reply = `PW全功能-反馈补充-${Date.now()}`;

  await page.goto("/feedback?new=1", { waitUntil: "networkidle" });
  const feedbackBody = page.getByPlaceholder("请输入反馈内容");
  await expect(feedbackBody).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "提交反馈" }).click();
  await expect(feedbackBody).toHaveAttribute("aria-invalid", "true");
  await expect(feedbackBody).toBeFocused();
  await expect(page.getByRole("alert").filter({ hasText: "请填写反馈内容" })).toBeVisible();
  await feedbackBody.fill(body);
  await expect(feedbackBody).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "提交反馈" }).click();

  await expect
    .poll(async () => {
      const feedback = await prisma.feedback.findFirst({
        where: { messages: { some: { body } } },
        select: { id: true },
      });
      return feedback?.id ?? "";
    })
    .not.toBe("");
  const createdFeedback = await prisma.feedback.findFirstOrThrow({
    where: { messages: { some: { body } } },
    select: { id: true },
  });
  const feedbackId = createdFeedback.id;

  const replyBody = page.getByPlaceholder("继续补充情况，或回复处理结果");
  const replyImageInput = replyBody.locator("xpath=ancestor::form").locator('input[type="file"]');
  await expect(replyBody).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "发送回复" }).click();
  await expect(replyBody).toHaveAttribute("aria-invalid", "true");
  await expect(replyImageInput).toHaveAttribute("aria-invalid", "true");
  await expect(replyBody).toBeFocused();
  await expect(
    page.getByRole("alert").filter({ hasText: "请填写回复或上传图片" }),
  ).toHaveCount(1);
  await replyBody.fill(reply);
  await expect(replyBody).not.toHaveAttribute("aria-invalid", "true");
  await expect(replyImageInput).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "发送回复" }).click();

  await expect
    .poll(async () => {
      return prisma.feedbackMessage.count({
        where: { feedbackId, body: { in: [body, reply] } },
      });
    })
    .toBe(2);

  await loginAsAdminUser(context, baseURL);
  const adminSessionResponse = await context.request.get("/api/auth/session");
  expect(adminSessionResponse.ok()).toBe(true);
  await expect(adminSessionResponse.json()).resolves.toMatchObject({
    user: {
      openId: fixtures.adminOpenId,
      name: "Playwright 管理员",
    },
  });
  await page.goto(`/feedback?selected=${feedbackId}`, {
    waitUntil: "networkidle",
  });
  await expect(page.getByText("反馈清单")).toBeVisible();
  await expect(page.getByRole("link", { name: "管理员面板" })).toBeVisible();
  await expect(page.getByText(body).last()).toBeVisible();
  const feedbackDetailHeader = page
    .getByText("反馈详情")
    .locator("xpath=ancestor::*[contains(@class,'border-b')][1]");
  await feedbackDetailHeader.getByRole("button", { name: "已关闭" }).click();

  await expect
    .poll(async () => {
      const feedback = await prisma.feedback.findUniqueOrThrow({
        where: { id: feedbackId },
        select: { status: true, closedAt: true },
      });
      return {
        status: feedback.status,
        closed: !!feedback.closedAt,
      };
    })
    .toEqual({ status: "CLOSED", closed: true });

  await feedbackDetailHeader.getByRole("button", { name: "处理中" }).click();
  await expect
    .poll(async () => {
      const feedback = await prisma.feedback.findUniqueOrThrow({
        where: { id: feedbackId },
        select: { status: true },
      });
      return feedback.status;
    })
    .toBe("IN_PROGRESS");

  await feedbackDetailHeader.getByRole("button", { name: "待处理" }).click();
  await expect
    .poll(async () => {
      const feedback = await prisma.feedback.findUniqueOrThrow({
        where: { id: feedbackId },
        select: { status: true },
      });
      return feedback.status;
    })
    .toBe("OPEN");
  await expectHealthyPage(page);
});

test("反馈图片上传限制会拦截非法类型、超大文件和超数量文件", async ({
  page,
  context,
  baseURL,
}) => {
  await loginAsNormalUser(context, baseURL, normalAuth);
  await page.goto("/feedback?new=1", { waitUntil: "networkidle" });
  const dialog = page.getByRole("dialog", { name: "提交反馈" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/单张不超过 20MB/)).toBeVisible();
  const imageInput = dialog.locator('input[type="file"]');

  await imageInput.setInputFiles([
    {
      name: "not-image.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not an image", "utf8"),
    },
  ]);
  await expect(page.getByText("反馈图片仅支持 PNG/JPG/WebP")).toBeVisible();
  await expect(imageInput).toHaveAttribute("aria-invalid", "true");

  await imageInput.setInputFiles([
    {
      name: "too-large.png",
      mimeType: "image/png",
      buffer: Buffer.alloc(21 * 1024 * 1024),
    },
  ]);
  await expect(page.getByText("单张反馈图片不能超过 20MB")).toBeVisible();

  await imageInput.setInputFiles(
    Array.from({ length: 10 }, (_, index) =>
      pngUpload(`feedback-${index}.png`),
    ),
  );
  await expect(page.getByText("最多上传 9 张图片")).toBeVisible();
  await expectHealthyPage(page);
});

function pngUpload(name: string) {
  return {
    name,
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=",
      "base64",
    ),
  };
}

function pdfUpload(name: string) {
  return {
    name,
    mimeType: "application/pdf",
    buffer: Buffer.from(
      "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n",
      "utf8",
    ),
  };
}

async function fillNewProcurementApplication(
  page: Page,
  itemName: string,
  lineTotal: string,
) {
  await page.getByText("请选择车组").click();
  await page.getByRole("option", { name: "重装" }).click();
  await page.getByText("请选择技术组").click();
  await page.getByRole("option", { name: "电控" }).click();
  await fillProcurementItemFields(page, itemName, lineTotal);
}

async function createProcurementOrderForNormalUser({
  orderNo,
  itemName,
  totalPrice,
  status,
}: {
  orderNo: string;
  itemName: string;
  totalPrice: number;
  status: "MANAGEMENT_REVIEW" | "TEACHER_REVIEW";
}) {
  const initiator = await prisma.user.findUniqueOrThrow({
    where: { openId: normalAuth.openId },
    select: { id: true },
  });
  return prisma.$transaction(async (tx) => {
    const order = await tx.purchaseOrder.create({
    data: {
      orderNo,
      initiatorId: initiator.id,
      initiatorName: normalAuth.name,
      team: "重装",
      techGroup: "电控",
      totalPrice,
      status,
      purchaseApprovalRound: status === "MANAGEMENT_REVIEW" ? 1 : 0,
      teamApproved: status === "TEACHER_REVIEW",
      techGroupApproved: status === "TEACHER_REVIEW",
      items: {
        create: [
          {
            name: itemName,
            spec: "PW-SPEC",
            purchaseLink: "https://example.com/playwright-card-item",
            quantity: 1,
            unitPrice: totalPrice,
          },
        ],
      },
    },
  });
    if (status === "MANAGEMENT_REVIEW") {
      await createPurchaseApprovalSnapshotTx(tx, order.id, 1, order.techGroup);
    }
    return order;
  });
}

async function fillProcurementItemFields(
  page: Page,
  itemName: string,
  lineTotal: string,
) {
  await page.getByLabel("物品名称").fill(itemName);
  await page.getByLabel("规格").fill("PW-SPEC");
  await page
    .getByPlaceholder("https://")
    .first()
    .fill("https://example.com/playwright-item");
  await page.getByLabel("行总价").fill(lineTotal);
}
