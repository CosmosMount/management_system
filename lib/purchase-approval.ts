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

/** Fix the active technical leaders for one submission round. Old rounds remain auditable. */
export async function createPurchaseApprovalSnapshotTx(
  tx: Prisma.TransactionClient,
  orderId: string,
  round: number,
  orderTechGroup: string,
) {
  const roles = await tx.userRole.findMany({
    where: {
      role: "TECH_GROUP_ADMIN",
      revokedAt: null,
      accountId: { not: null },
      account: { person: { is: { status: "ACTIVE" } } },
    },
    select: {
      accountId: true,
      techGroup: true,
      account: {
        select: {
          person: { select: { displayName: true } },
          identities: {
            where: { provider: "FEISHU", tenantId: "default", openId: { not: null } },
            select: { openId: true },
          },
        },
      },
    },
  });
  const leaders = new Map<string, { name: string; groups: Set<string> }>();
  for (const role of roles) {
    if (!role.accountId || !role.account?.person ||
        !role.account.identities.some((identity) => identity.openId?.trim())) {
      throw new Error("技术组组长缺少有效飞书身份，请联系管理员配置后提交");
    }
    const leader = leaders.get(role.accountId) ?? {
      name: role.account.person.displayName,
      groups: new Set<string>(),
    };
    leader.groups.add(role.techGroup);
    leaders.set(role.accountId, leader);
  }
  if (leaders.size === 0) {
    throw new Error("尚未配置有效的技术组组长，无法提交采购申请");
  }
  if (![...leaders.values()].some((leader) => leader.groups.has(orderTechGroup))) {
    throw new Error("该订单所属技术组尚未配置有效组长，无法提交采购申请");
  }
  await tx.purchaseApproval.createMany({
    data: [...leaders].map(([approverId, leader]) => ({
      orderId,
      round,
      approverId,
      approverName: leader.name,
      techGroups: [...leader.groups].sort().join("、"),
    })),
  });
}

export async function collectPendingPurchaseApproverOpenIds(orderId: string) {
  const order = await prisma.purchaseOrder.findUnique({
    where: { id: orderId },
    select: { status: true, purchaseApprovalRound: true },
  });
  if (!order || order.status !== "MANAGEMENT_REVIEW") return [];
  const approvals = await prisma.purchaseApproval.findMany({
    where: { orderId, round: order.purchaseApprovalRound, approvedAt: null },
    select: {
      approver: {
        select: {
          person: { select: { status: true } },
          reimbursementRoles: {
            where: { role: "TECH_GROUP_ADMIN", revokedAt: null },
            select: { id: true },
            take: 1,
          },
          identities: {
            where: { provider: "FEISHU", tenantId: "default", openId: { not: null } },
            select: { openId: true },
          },
        },
      },
    },
  });
  return [...new Set(approvals.flatMap(({ approver }) =>
    approver.person?.status === "ACTIVE" && approver.reimbursementRoles.length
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
    select: { status: true, purchaseApprovalRound: true },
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
    select: { approvedAt: true },
  });
  const role = await tx.userRole.findFirst({
    where: { accountId: actor.accountId, role: "TECH_GROUP_ADMIN", revokedAt: null },
    select: { id: true },
  });
  if (!approval || approval.approvedAt || !role) throw new Error("无驳回权限");
}

export async function approvePurchaseByOpenId(openId: string, orderId: string) {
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
    if (order.status !== OrderStatus.MANAGEMENT_REVIEW) {
      throw new Error("当前状态不允许此操作");
    }
    const user = await tx.user.findUnique({
      where: { openId }, select: { accountId: true, name: true },
    });
    if (!user?.accountId) throw new Error("当前账号未关联统一账号，请重新登录后重试");
    const role = await tx.userRole.findFirst({
      where: {
        accountId: user.accountId,
        role: "TECH_GROUP_ADMIN",
        revokedAt: null,
        account: { person: { is: { status: "ACTIVE" } } },
      },
      select: { id: true },
    });
    if (!role) throw new Error("无技术组组长审批权限");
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
    const remaining = await tx.purchaseApproval.count({
      where: { orderId, round: order.purchaseApprovalRound, approvedAt: null },
    });
    if (remaining > 0) return { advanced: false };
    const approvals = await tx.purchaseApproval.findMany({
      where: { orderId, round: order.purchaseApprovalRound },
      orderBy: { approvedAt: "asc" },
    });
    const groupApprover = approvals.find((approval) => approval.techGroups.split("、").includes(order.techGroup));
    if (!groupApprover?.approvedAt) throw new Error("订单所属技术组组长审批记录缺失，请联系管理员");
    const updated = await tx.purchaseOrder.update({
      where: { id: orderId },
      data: {
        status: OrderStatus.TEACHER_REVIEW,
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
        actionSummary: "本轮所有技术组组长已通过采购申请，提交所属技术组指导老师审批",
      },
      getDefaultNotificationContext(),
    );
    return { advanced: true };
  });
  if (result.advanced) {
    await refreshProcurementFeishuCards(orderId, "所有技术组组长已通过，已提交指导老师审批");
    drainNotificationOutboxSoon();
  }
  return {
    message: result.advanced ? "所有技术组组长已通过，已提交指导老师审批" : "采购审批已通过，等待其他技术组组长",
  };
}
