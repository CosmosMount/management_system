import { OrderStatus, Prisma } from "@prisma/client";
import { lockActiveProcurementUserTx, requireActiveProcurementUser } from "@/lib/active-account";
import { refreshProcurementFeishuCards } from "@/lib/feishu-procurement-card-sync";
import { drainNotificationOutboxSoon } from "@/lib/notification-delivery";
import { enqueueOrderNotificationTx, orderNotificationEventKey } from "@/lib/notification-producers/procurement";
import { prisma } from "@/lib/prisma";
import { mapOrderItems } from "@/lib/procurement-notification-contract";
import { getDefaultNotificationContext } from "@/lib/request-origin";
import { stepTimerResetFields } from "@/lib/order-step-timer";
import { requireApproverSignature } from "@/lib/user-signature";

async function assertCurrentApprovalRole(
  tx: Prisma.TransactionClient,
  accountId: string,
  kind: "TECH_GROUP_LEADER" | "MANAGEMENT",
  techGroup: string,
) {
  const role = await tx.userRole.findFirst({
    where: {
      accountId, revokedAt: null,
      account: { person: { is: { status: "ACTIVE" } } },
      ...(kind === "TECH_GROUP_LEADER"
        ? { role: "TECH_GROUP_ADMIN", techGroup }
        : { role: { in: ["TEAM_CAPTAIN", "PROJECT_MANAGER", "OPERATIONS_MANAGER"] } }),
    },
    select: { id: true },
  });
  if (!role) throw new Error("当前账号已无此采购审批权限");
}

/** Fix the active technical leaders for one submission round. Old rounds remain auditable. */
export async function createPurchaseApprovalSnapshotTx(
  tx: Prisma.TransactionClient,
  orderId: string,
  round: number,
  orderTechGroup: string,
) {
  const leaders = await tx.userRole.findMany({
    where: { role: "TECH_GROUP_ADMIN", techGroup: orderTechGroup, revokedAt: null, accountId: { not: null }, account: { person: { is: { status: "ACTIVE" } } } },
    select: { accountId: true, techGroup: true, account: { select: { person: { select: { displayName: true } }, identities: { where: { provider: "FEISHU", tenantId: "default", openId: { not: null } }, select: { openId: true } } } } },
  });
  const managers = await tx.account.findMany({
    where: { person: { status: "ACTIVE" }, OR: [
      { reimbursementRoles: { some: { role: { in: ["TEAM_CAPTAIN", "PROJECT_MANAGER", "OPERATIONS_MANAGER"] }, revokedAt: null } } },
    ] },
    select: { id: true, person: { select: { displayName: true } }, identities: { where: { provider: "FEISHU", tenantId: "default", openId: { not: null } }, select: { openId: true } } },
  });
  const leaderRows = leaders.filter((r) => r.accountId && r.account?.person && r.account.identities.some((i) => i.openId?.trim()));
  const managerRows = managers.filter((r) => !leaderRows.some((leader) => leader.accountId === r.id) && r.person && r.identities.some((i) => i.openId?.trim()));
  if (!leaderRows.length) throw new Error("该订单所属技术组尚未配置有效组长，无法提交采购申请");
  if (!managerRows.length) throw new Error("尚未配置有效的队长、项目管理或运营经理，无法提交采购申请");
  await tx.purchaseApproval.createMany({ data: [
    ...[...new Map(leaderRows.map((r) => [r.accountId, r])).values()].map((r) => ({ orderId, round, approverId: r.accountId!, approverName: r.account!.person!.displayName, techGroups: orderTechGroup, kind: "TECH_GROUP_LEADER" as const })),
    ...managerRows.map((r) => ({ orderId, round, approverId: r.id, approverName: r.person!.displayName, techGroups: "", kind: "MANAGEMENT" as const })),
  ] });
}

export async function collectPendingPurchaseApproverOpenIds(orderId: string) {
  const order = await prisma.purchaseOrder.findUnique({
    where: { id: orderId },
    select: { status: true, techGroup: true, purchaseApprovalRound: true },
  });
  if (!order || order.status !== "MANAGEMENT_REVIEW") return [];
  const approvals = await prisma.purchaseApproval.findMany({
    where: { orderId, round: order.purchaseApprovalRound },
    select: {
      kind: true,
      approvedAt: true,
      approver: {
        select: {
          person: { select: { status: true } },
          reimbursementRoles: {
            where: { revokedAt: null },
            select: { role: true, techGroup: true },
          },
          identities: {
            where: { provider: "FEISHU", tenantId: "default", openId: { not: null } },
            select: { openId: true },
          },
        },
      },
    },
  });
  return [...new Set(approvals.filter((row) => !approvals.some((done) => done.kind === row.kind && done.approvedAt)).flatMap(({ kind, approver }) =>
    approver.person?.status === "ACTIVE" && (approver.reimbursementRoles.some((role) => kind === "MANAGEMENT" ? ["TEAM_CAPTAIN", "PROJECT_MANAGER", "OPERATIONS_MANAGER"].includes(role.role) : role.role === "TECH_GROUP_ADMIN" && role.techGroup === order.techGroup))
      ? approver.identities.flatMap(({ openId }) => openId?.trim() ? [openId] : [])
      : [],
  ))];
}

export async function assertCanRejectCurrentPurchaseTx(
  tx: Prisma.TransactionClient,
  orderId: string,
  openId: string,
) {
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${orderId} FOR UPDATE`);
  const order = await tx.purchaseOrder.findUnique({
    where: { id: orderId },
    select: { status: true, techGroup: true, purchaseApprovalRound: true },
  });
  if (order?.status !== OrderStatus.MANAGEMENT_REVIEW) {
    throw new Error("订单状态已更新，请刷新后重试");
  }
  const actor = await tx.user.findUnique({ where: { openId }, select: { accountId: true } });
  if (!actor?.accountId) throw new Error("无驳回权限");
  const administrator = await tx.systemRoleAssignment.findFirst({
    where: { accountId: actor.accountId, role: "SUPER_ADMINISTRATOR", revokedAt: null, team: "", techGroup: "" },
    select: { id: true },
  });
  if (administrator) return;
  const approval = await tx.purchaseApproval.findUnique({
    where: { orderId_round_approverId: { orderId, round: order.purchaseApprovalRound, approverId: actor.accountId } },
    select: { approvedAt: true, kind: true },
  });
  if (!approval || approval.approvedAt) throw new Error("无驳回权限");
  await assertCurrentApprovalRole(tx, actor.accountId, approval.kind, order.techGroup);
  const completed = await tx.purchaseApproval.count({ where: { orderId, round: order.purchaseApprovalRound, kind: approval.kind, approvedAt: { not: null } } });
  if (completed) throw new Error("该类别已完成审批");
}

export async function approvePurchaseByOpenId(openId: string, orderId: string, expectedStatusEnteredAt: string) {
  await requireActiveProcurementUser(openId);
  await requireApproverSignature(openId);
  const result = await prisma.$transaction(async (tx) => {
    await lockActiveProcurementUserTx(tx, openId);
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "PurchaseOrder" WHERE "id" = ${orderId} FOR UPDATE`);
    const order = await tx.purchaseOrder.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
    if (!order) throw new Error("订单不存在");
    if (order.status !== OrderStatus.MANAGEMENT_REVIEW || order.statusEnteredAt.toISOString() !== expectedStatusEnteredAt) {
      throw new Error("当前状态不允许此操作");
    }
    const user = await tx.user.findUnique({
      where: { openId }, select: { accountId: true, name: true },
    });
    if (!user?.accountId) throw new Error("当前账号未关联统一账号，请重新登录后重试");
    const approvalRecord = await tx.purchaseApproval.findUnique({ where: { orderId_round_approverId: { orderId, round: order.purchaseApprovalRound, approverId: user.accountId } }, select: { kind: true, techGroups: true, approvedAt: true } });
    if (!approvalRecord) throw new Error("无采购审批权限");
    if (approvalRecord.kind === "TECH_GROUP_LEADER" && !approvalRecord.techGroups.split("、").includes(order.techGroup)) throw new Error("无该订单技术组审批权限");
    await assertCurrentApprovalRole(tx, user.accountId, approvalRecord.kind, order.techGroup);
    const completed = await tx.purchaseApproval.count({ where: { orderId, round: order.purchaseApprovalRound, kind: approvalRecord.kind, approvedAt: { not: null } } });
    if (completed) throw new Error("该类别已完成审批");
    const approved = await tx.purchaseApproval.updateMany({
      where: {
        orderId,
        round: order.purchaseApprovalRound,
        approverId: user.accountId,
        approvedAt: null,
      },
      data: { approvedAt: new Date(), approvedOpenId: openId },
    });
    if (approved.count !== 1) throw new Error("无操作权限或已审核");
    const approvals = await tx.purchaseApproval.findMany({
      where: { orderId, round: order.purchaseApprovalRound },
      orderBy: { approvedAt: "asc" },
    });
    const groupApprover = approvals.find((approval) => approval.approvedAt && approval.kind === "TECH_GROUP_LEADER" && approval.techGroups.split("、").includes(order.techGroup));
    const managementApprover = approvals.find((approval) => approval.kind === "MANAGEMENT" && approval.approvedAt);
    if (!groupApprover?.approvedAt || !managementApprover) return { advanced: false };
    const updated = await tx.purchaseOrder.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.TEACHER_REVIEW,
        teamApproved: true,
        teamApproverAccountId: managementApprover.approverId,
        teamApproverOpenId: managementApprover.approvedOpenId,
        techGroupApproved: true,
        techGroupApproverAccountId: groupApprover.approverId,
        techGroupApproverOpenId: groupApprover.approvedOpenId,
        ...stepTimerResetFields(),
      },
    });
    await enqueueOrderNotificationTx(
      tx,
      orderNotificationEventKey(updated),
      {
        id: updated.id,
        orderNo: updated.orderNo,
        initiatorName: updated.initiatorName,
        totalPrice: updated.totalPrice,
        status: updated.status,
        statusEnteredAt: updated.statusEnteredAt,
        team: updated.team,
        techGroup: updated.techGroup,
        items: mapOrderItems(order.items),
        operatorName: user.name,
        actionSummary: "技术组组长及管理审批均已通过，提交所属技术组指导老师审批",
      },
      getDefaultNotificationContext(),
    );
    return { advanced: true };
  });
  if (result.advanced) {
    await refreshProcurementFeishuCards(orderId, "技术组组长及管理审批均已通过，已提交指导老师审批");
    drainNotificationOutboxSoon();
  }
  return {
    message: result.advanced ? "技术组组长及管理审批均已通过，已提交指导老师审批" : "采购审批已通过，等待另一类审批人",
  };
}
