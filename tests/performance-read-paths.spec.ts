// @playwright-project node-db
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { prisma } from "../lib/prisma";
import { getAccountAuthorizationContextForOpenId } from "../lib/account-authorization";
import { getLiveVersion } from "../lib/live-version";
import { getOpenIdsByRoleScopes, getUserRoles } from "../lib/permissions";
import { getBudgetPoolView, listBudgetPoolViews } from "../lib/procurement-budget";
import { resolveProcurementHandlerNames } from "../lib/procurement-order-handlers";
import {
  getProjectManagementActorForFeishuUser,
  resolveFeishuIdentityForUser,
} from "../lib/project-management/identity";
import { stableIdentityHash } from "../lib/project-management/identity/identity-support";
import {
  getRequestUnreadInAppNotificationCount,
  getUnreadInAppNotificationCount,
  listRequestInAppNotifications,
} from "../lib/project-management/queries/notification-queries";
import { markInAppNotificationRead } from "../lib/project-management/application/notification-service";

test("稳定身份的并发读取不更新时间戳或用旧会话覆盖通讯录资料，撤权及停用立即生效", async () => {
  const identity = await createIdentity("当前通讯录姓名");
  const oldTime = new Date("2020-01-01T00:00:00Z");
  await prisma.account.update({
    where: { id: identity.account.id },
    data: { lastLoginAt: oldTime, updatedAt: oldTime },
  });
  await prisma.accountIdentity.update({
    where: { id: identity.identity.id },
    data: { updatedAt: oldTime },
  });
  const role = await prisma.systemRoleAssignment.create({
    data: { accountId: identity.account.id, role: "PROJECT_ADMINISTRATOR" },
  });
  const before = await identityRows(identity.account.id);
  const input = { openId: identity.identity.openId!, name: "旧会话姓名", avatar: "/old-avatar" };
  const actors = await Promise.all(Array.from({ length: 4 }, () =>
    getProjectManagementActorForFeishuUser(input),
  ));
  expect(actors.every((actor) => actor.accountId === identity.account.id && actor.isActive)).toBe(true);
  expect(actors[0]!.systemRoles).toEqual([{ role: "PROJECT_ADMINISTRATOR", team: "", techGroup: "" }]);
  expect(await identityRows(identity.account.id)).toEqual(before);

  await prisma.systemRoleAssignment.update({ where: { id: role.id }, data: { revokedAt: new Date() } });
  expect((await getProjectManagementActorForFeishuUser(input)).systemRoles).toEqual([]);
  await prisma.systemRoleAssignment.update({ where: { id: role.id }, data: { revokedAt: null } });
  await prisma.person.update({ where: { id: identity.person.id }, data: { status: "INACTIVE" } });
  expect(await getProjectManagementActorForFeishuUser(input)).toMatchObject({ isActive: false, systemRoles: [] });
  expect(await getAccountAuthorizationContextForOpenId(input.openId)).toBeNull();
  expect(await getUserRoles(input.openId)).toEqual([]);
  expect((await prisma.account.findUniqueOrThrow({ where: { id: identity.account.id } })).lastLoginAt).toEqual(oldTime);
});

test("身份读取保留首次绑定和 unionId 升级，显式登录同步仍更新资料", async () => {
  const openId = `ou_perf_${randomUUID()}`;
  const first = await getProjectManagementActorForFeishuUser({ openId, name: "首次绑定" });
  const unionId = `on_perf_${randomUUID()}`;
  const upgraded = await getProjectManagementActorForFeishuUser({ openId, unionId, name: "升级资料" });
  expect(upgraded.accountId).toBe(first.accountId);
  const rotatedOpenId = `ou_perf_rotated_${randomUUID()}`;
  expect(await getProjectManagementActorForFeishuUser({ openId: rotatedOpenId, unionId, name: "轮换资料" }))
    .toMatchObject({ accountId: first.accountId, openId: rotatedOpenId });
  const oldTime = new Date("2020-01-01T00:00:00Z");
  await prisma.account.update({ where: { id: first.accountId }, data: { lastLoginAt: oldTime } });
  const loggedIn = await resolveFeishuIdentityForUser({ openId: rotatedOpenId, unionId, name: "新登录资料" });
  expect(loggedIn.account.lastLoginAt!.getTime()).toBeGreaterThan(oldTime.getTime());
  expect(loggedIn.person.displayName).toBe("新登录资料");
  expect(loggedIn.reimbursementUser.name).toBe("新登录资料");
});

test("只读身份遇到跨账号映射或报销用户冲突时仍拒绝并写脱敏冲突审计", async () => {
  const first = await createIdentity("身份甲");
  const second = await createIdentity("身份乙");
  try {
    await prisma.user.update({ where: { id: second.reimbursementUser.id }, data: { unionId: null } });
    await expect(getProjectManagementActorForFeishuUser({
      openId: first.identity.openId!, unionId: second.identity.unionId,
    })).rejects.toThrow("飞书身份已关联多个项目管理账号");

    // 身份映射自身一致，但报销用户 unionId 被另一个账号占用，不能走快路径。
    await prisma.user.update({ where: { id: first.reimbursementUser.id }, data: { unionId: null } });
    await prisma.user.update({ where: { id: second.reimbursementUser.id }, data: { unionId: first.identity.unionId } });
    await expect(getProjectManagementActorForFeishuUser({
      openId: first.identity.openId!, unionId: first.identity.unionId,
    })).rejects.toThrow("飞书报销用户身份存在冲突");
    const audit = await prisma.domainAuditEvent.findFirstOrThrow({
      where: {
        action: "pm.identity.conflict",
        entityId: stableIdentityHash(`FEISHU:default:${first.identity.unionId}`),
      },
    });
    expect(JSON.stringify(audit.before)).not.toContain(first.identity.openId);
    expect(JSON.stringify(audit.before)).not.toContain(first.identity.unionId);
    expect(audit.after).toEqual({ status: "ADMIN_REVIEW_REQUIRED" });
  } finally {
    // 释放第一人的 unionId 后再恢复，不能污染随后整套身份/回填用例。
    await prisma.user.update({ where: { id: second.reimbursementUser.id }, data: { unionId: second.identity.unionId } });
    await prisma.user.update({ where: { id: first.reimbursementUser.id }, data: { unionId: first.identity.unionId } });
  }
});

test("版本查询复用上下文时保持响应格式，下一次授权读取感知撤权", async () => {
  const identity = await createIdentity("版本权限用户");
  const openId = identity.identity.openId!;
  const assignment = await prisma.systemRoleAssignment.create({
    data: { accountId: identity.account.id, role: "SUPER_ADMINISTRATOR" },
  });
  const authorization = await getAccountAuthorizationContextForOpenId(openId);
  const context = { scope: "profile" as const, userOpenId: openId, isSuperAdmin: true };
  const firstVersion = await getLiveVersion(context, authorization);
  expect(firstVersion).toBe(await getLiveVersion(context));
  expect(firstVersion).toContain("SUPER_ADMINISTRATOR");
  expect(firstVersion).toContain("orders::0");
  await prisma.systemRoleAssignment.update({ where: { id: assignment.id }, data: { revokedAt: new Date() } });
  const revoked = await getAccountAuthorizationContextForOpenId(openId);
  expect(revoked?.isSuperAdministrator).toBe(false);
  const nextVersion = await getLiveVersion({ ...context, isSuperAdmin: false }, revoked);
  expect(nextVersion).not.toBe(firstVersion);
  expect(nextVersion).not.toContain("SUPER_ADMINISTRATOR");
  expect(await getLiveVersion({ ...context, scope: "admin", isSuperAdmin: false }, revoked))
    .toMatch(/^admin:forbidden\|roles:/);
});

test("批量处理人查询保留角色范围、在职和撤权过滤及当前审批轮次", async () => {
  const suffix = randomUUID();
  const teamA = "通用";
  const teamB = "飞镖";
  const techGroup = "宣运";
  const scopes = [
    { role: "FINANCE" as const, team: teamA, techGroup: "ignored" },
    { role: "FINANCE" as const, team: teamB, techGroup: "" },
    { role: "TEACHER" as const, team: "ignored", techGroup },
    { role: "FINANCE" as const, team: "", techGroup },
  ];
  const previous = await getOpenIdsByRoleScopes(scopes);
  const [financeA, financeB, teacher, inactive, revoked] = await Promise.all([
    createIdentity("甲组报销员"), createIdentity("乙组报销员"), createIdentity("指导老师"),
    createIdentity("停用报销员"), createIdentity("撤权报销员"),
  ]);
  const fixtureAccountIds = [financeA, financeB, teacher, inactive, revoked].map((identity) => identity.account.id);
  try {
    await prisma.userRole.createMany({ data: [
      { accountId: financeA.account.id, openId: financeA.identity.openId!, role: "FINANCE", team: teamA },
      { accountId: financeB.account.id, openId: financeB.identity.openId!, role: "FINANCE", team: teamB },
      { accountId: teacher.account.id, openId: teacher.identity.openId!, role: "TEACHER", techGroup },
      { accountId: inactive.account.id, openId: inactive.identity.openId!, role: "FINANCE", team: teamA },
      { accountId: revoked.account.id, openId: revoked.identity.openId!, role: "FINANCE", team: teamA, revokedAt: new Date() },
    ] });
    await prisma.person.update({ where: { id: inactive.person.id }, data: { status: "INACTIVE" } });
    const recipients = await getOpenIdsByRoleScopes(scopes);
    expect(recipients.map((ids, index) => ids.filter((id) => !previous[index]!.includes(id))))
      .toEqual([[financeA.identity.openId], [financeB.identity.openId], [teacher.identity.openId], []]);
    const managementOrder = await prisma.purchaseOrder.create({ data: {
      orderNo: `PERF-${suffix}`, initiatorId: financeA.reimbursementUser.id, initiatorName: "申请人",
      team: teamA, techGroup, status: "MANAGEMENT_REVIEW", purchaseApprovalRound: 2,
      purchaseApprovals: { create: [
        { round: 1, approverId: financeA.account.id, approverName: "旧轮次待办", techGroups: "[]" },
        { round: 2, approverId: financeA.account.id, approverName: "当前待审批", techGroups: "[]" },
        { round: 2, approverId: teacher.account.id, approverName: "当前已审批", techGroups: "[]", approvedAt: new Date() },
      ] },
    } });
    const base = { team: teamA, techGroup, initiatorName: "申请人", teamApproved: false, techGroupApproved: false };
    const assignedOrders = await prisma.purchaseOrder.createManyAndReturn({ data: [
      { orderNo: `PERF-FIN-A-${suffix}`, initiatorId: financeA.reimbursementUser.id, initiatorName: "申请人", team: teamA, techGroup, status: "PENDING_FINANCE_REVIEW", reimbursementAccountId: financeA.account.id },
      { orderNo: `PERF-FIN-B-${suffix}`, initiatorId: financeA.reimbursementUser.id, initiatorName: "申请人", team: teamB, techGroup, status: "PENDING_FINANCE_REVIEW", reimbursementAccountId: financeB.account.id },
    ] });
    const names = await resolveProcurementHandlerNames([
      { ...base, id: assignedOrders[0].id, status: "PENDING_FINANCE_REVIEW" },
      { ...base, id: assignedOrders[1].id, team: teamB, status: "PENDING_FINANCE_REVIEW" },
      { ...base, id: "teacher", status: "TEACHER_REVIEW" },
      { ...base, id: "own", status: "PENDING_APPLICANT_DOCS" },
      { ...base, id: managementOrder.id, status: "MANAGEMENT_REVIEW" },
      { ...base, id: "empty", team: "", status: "PENDING_FINANCE_REVIEW" },
    ]);
    expect(names.get(assignedOrders[0].id)!.split("、")).toContain("甲组报销员");
    expect(names.get(assignedOrders[1].id)!.split("、")).toContain("乙组报销员");
    expect(names.get("teacher")!.split("、")).toContain("指导老师");
    expect(names.get(assignedOrders[0].id)).not.toMatch(/乙组报销员|停用报销员|撤权报销员/);
    expect(names.get(assignedOrders[1].id)).not.toContain("甲组报销员");
    expect(names.get("own")).toBe("申请人");
    expect(names.get(managementOrder.id)).toBe("当前待审批");
    expect(names.get("empty")).toBe("待采购人指定报销员");
  } finally {
    await prisma.purchaseOrder.deleteMany({ where: { orderNo: { in: [`PERF-${suffix}`, `PERF-FIN-A-${suffix}`, `PERF-FIN-B-${suffix}`] } } });
    await prisma.userRole.deleteMany({ where: { accountId: { in: fixtureAccountIds } } });
  }
});

test("预算批量聚合保持订单状态、团队、规范行及各周期历史告警口径", async () => {
  const suffix = randomUUID();
  const period = `perf-${suffix}`;
  const teamA = `perf-a-${suffix}`;
  const teamB = `perf-b-${suffix}`;
  const teamC = `perf-c-${suffix}`;
  const user = await createIdentity("预算采购人");
  await prisma.procurementBudgetPool.createMany({ data: [
    { description: "甲项目", team: teamA, techGroup: "", period, budgetAmount: 100, lastAlertThreshold: 70, sortOrder: 0 },
    { description: "甲项目", team: teamA, techGroup: "机械", period, budgetAmount: 999, lastAlertThreshold: 100, sortOrder: 1 },
    { description: "乙项目", team: teamB, techGroup: "", period, budgetAmount: 200, lastAlertThreshold: 80, sortOrder: 2 },
    { description: "丙项目", team: teamC, techGroup: "电控", period, budgetAmount: 300, lastAlertThreshold: 100, sortOrder: 3 },
  ] });
  await prisma.purchaseOrder.createMany({ data: [
    { orderNo: `PERF-A-${suffix}`, team: teamA, techGroup: "", initiatorId: user.reimbursementUser.id, initiatorName: "预算采购人", totalPrice: 20, status: "COMPLETED" },
    { orderNo: `PERF-DRAFT-${suffix}`, team: teamA, techGroup: "", initiatorId: user.reimbursementUser.id, initiatorName: "预算采购人", totalPrice: 1000, status: "DRAFT" },
    { orderNo: `PERF-REJECTED-${suffix}`, team: teamA, techGroup: "", initiatorId: user.reimbursementUser.id, initiatorName: "预算采购人", totalPrice: 1000, status: "REJECTED" },
    { orderNo: `PERF-B-${suffix}`, team: teamB, techGroup: "", initiatorId: user.reimbursementUser.id, initiatorName: "预算采购人", totalPrice: 30, status: "PENDING_FINANCE_REVIEW" },
  ] });
  await prisma.notificationOutbox.createMany({ data: [
    { eventKey: `procurement:budget:${teamA}:90:${period}`, channel: "FEISHU", type: "TEST", payload: "{}", status: "SENT" },
    { eventKey: `procurement:budget:${teamA}:100:other-${period}`, channel: "FEISHU", type: "TEST", payload: "{}", status: "SENT" },
    { eventKey: `procurement:budget:${teamB}:100:${period}`, channel: "FEISHU", type: "TEST", payload: "{}", status: "SENT" },
  ] });
  const views = await listBudgetPoolViews(period);
  expect(views.map(({ team, usedAmount, budgetAmount, lastAlertThreshold }) => ({ team, usedAmount, budgetAmount, lastAlertThreshold })))
    .toEqual([
      { team: teamA, usedAmount: 20, budgetAmount: 100, lastAlertThreshold: 90 },
      { team: teamB, usedAmount: 30, budgetAmount: 200, lastAlertThreshold: 80 },
      { team: teamC, usedAmount: 0, budgetAmount: 300, lastAlertThreshold: 0 },
    ]);
  for (const view of views) {
    expect(await getBudgetPoolView(view.poolIds[0]!)).toEqual(view);
  }
  expect(await listBudgetPoolViews(`empty-${suffix}`)).toEqual([]);
});

test("通知请求读取不串账号，读后发生的范围变更仍由标记已读实时复核", async () => {
  const first = await createIdentity("通知甲");
  const second = await createIdentity("通知乙");
  const actor = await getProjectManagementActorForFeishuUser({ openId: first.identity.openId! });
  const otherActor = await getProjectManagementActorForFeishuUser({ openId: second.identity.openId! });
  const summary = await prisma.personalSummary.create({ data: {
    account: { connect: { id: first.account.id } }, markdown: "仅本人的总结", requiresApprovalAdministrator: false,
    run: { create: { eventKey: `perf-summary-${randomUUID()}`, trigger: "MANUAL", status: "SUCCEEDED" } },
  } });
  const notification = await prisma.inAppNotification.create({ data: {
    recipientAccountId: first.account.id, category: "TASK", title: "个人总结",
    entityType: "PersonalSummary", entityId: summary.id,
  } });
  expect((await listRequestInAppNotifications({ actor })).items.map((row) => row.id)).toEqual([notification.id]);
  expect(await getRequestUnreadInAppNotificationCount(actor)).toBe(1);
  expect((await listRequestInAppNotifications({ actor: otherActor })).items).toEqual([]);
  expect(await getRequestUnreadInAppNotificationCount(otherActor)).toBe(0);
  await expect(markInAppNotificationRead(otherActor, { notificationId: notification.id })).rejects.toThrow();

  await prisma.personalSummary.update({ where: { id: summary.id }, data: { requiresApprovalAdministrator: true } });
  await expect(markInAppNotificationRead(actor, { notificationId: notification.id })).rejects.toThrow();
  expect(await getUnreadInAppNotificationCount(actor)).toBe(0);
  expect((await prisma.inAppNotification.findUniqueOrThrow({ where: { id: notification.id } })).readAt).toBeNull();
  await prisma.personalSummary.update({ where: { id: summary.id }, data: { requiresApprovalAdministrator: false } });
  await markInAppNotificationRead(actor, { notificationId: notification.id });
  expect(await getUnreadInAppNotificationCount(actor)).toBe(0);
});

async function createIdentity(name: string) {
  return resolveFeishuIdentityForUser({ openId: `ou_perf_${randomUUID()}`, unionId: `on_perf_${randomUUID()}`, name });
}

async function identityRows(accountId: string) {
  return prisma.account.findUniqueOrThrow({
    where: { id: accountId },
    include: { identities: true, person: true, reimbursementUser: true },
  });
}
