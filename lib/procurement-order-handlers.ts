import type { OrderStatus, UserRoleType } from "@prisma/client";
import { getOpenIdsByRoleScopes } from "@/lib/permissions";
import { roleLabels, statusApproverRole } from "@/lib/permissions-client";
import { prisma } from "@/lib/prisma";

export type OrderForHandlerLookup = {
  id: string;
  status: OrderStatus;
  team: string;
  techGroup: string;
  initiatorName: string;
  teamApproved: boolean;
  techGroupApproved: boolean;
};

type RoleScope = {
  role: UserRoleType;
  team: string;
  techGroup: string;
};

function roleScopeKey(scope: RoleScope): string {
  return JSON.stringify([scope.role, scope.team, scope.techGroup]);
}

function roleFallbackLabel(scope: RoleScope): string {
  const base = roleLabels[scope.role];
  if (
    (scope.role === "TECH_GROUP_ADMIN" || scope.role === "TEACHER") &&
    scope.techGroup?.trim()
  ) {
    return `${base}（${scope.techGroup}）`;
  }
  if (scope.team?.trim()) {
    return `${base}（${scope.team}）`;
  }
  return base;
}

function collectRoleScopes(order: OrderForHandlerLookup): RoleScope[] {
  if (order.status === "MANAGEMENT_REVIEW") {
    return [];
  }

  if (
    order.status === "PENDING_APPLICANT_DOCS" ||
    order.status === "PENDING_APPLICANT_CONFIRM" ||
    order.status === "PURCHASE_APPROVED"
  ) {
    return [];
  }

  const role = statusApproverRole[order.status];
  if (!role) return [];

  if (role === "TEAM_ADMIN" || role === "FINANCE") {
    return [{ role, team: order.team, techGroup: "" }];
  }
  return [{ role, team: "", techGroup: order.techGroup }];
}

function formatHandlerNames(
  scopes: RoleScope[],
  namesByScope: Map<string, string[]>,
): string {
  const names = scopes.flatMap((scope) => namesByScope.get(roleScopeKey(scope)) ?? []);
  const unique = [...new Set(names)];
  if (unique.length > 0) {
    return unique.join("、");
  }
  if (scopes.length > 0) {
    return scopes.map(roleFallbackLabel).join("、");
  }
  return "—";
}

/** 批量解析在途订单当前环节的处理人姓名 */
export async function resolveProcurementHandlerNames(
  orders: OrderForHandlerLookup[],
): Promise<Map<string, string>> {
  const scopesByOrder = new Map<string, RoleScope[]>();
  const uniqueScopes = new Map<string, RoleScope>();

  for (const order of orders) {
    if (
      order.status === "PENDING_APPLICANT_DOCS" ||
      order.status === "PENDING_APPLICANT_CONFIRM" ||
      order.status === "PURCHASE_APPROVED"
    ) {
      continue;
    }
    const scopes = collectRoleScopes(order);
    scopesByOrder.set(order.id, scopes);
    for (const scope of scopes) {
      uniqueScopes.set(roleScopeKey(scope), scope);
    }
  }

  const namesByScope = new Map<string, string[]>();
  const scopes = [...uniqueScopes.values()];
  const openIdsByScope = await getOpenIdsByRoleScopes(scopes);
  const allOpenIds = [...new Set(openIdsByScope.flat())];
  const users = allOpenIds.length > 0
    ? await prisma.user.findMany({
        where: { openId: { in: allOpenIds } },
        select: { openId: true, name: true },
        orderBy: { name: "asc" },
      })
    : [];
  scopes.forEach((scope, index) => {
    const openIds = new Set(openIdsByScope[index]);
    namesByScope.set(roleScopeKey(scope), users.filter((user) => openIds.has(user.openId)).map((user) => user.name));
  });

  const result = new Map<string, string>();
  for (const order of orders) {
    if (
      order.status === "PENDING_APPLICANT_DOCS" ||
      order.status === "PENDING_APPLICANT_CONFIRM" ||
      order.status === "PURCHASE_APPROVED"
    ) {
      result.set(order.id, order.initiatorName);
      continue;
    }
    const scopes = scopesByOrder.get(order.id) ?? [];
    result.set(order.id, formatHandlerNames(scopes, namesByScope));
  }
  const managementOrderIds = orders.filter((order) => order.status === "MANAGEMENT_REVIEW").map((order) => order.id);
  const managementOrders = managementOrderIds.length > 0 ? await prisma.purchaseOrder.findMany({
    where: { id: { in: managementOrderIds } },
    select: {
      id: true,
      purchaseApprovalRound: true,
      purchaseApprovals: { select: { round: true, approvedAt: true, approverName: true } },
    },
  }) : [];
  for (const order of managementOrders) {
    const pending = order.purchaseApprovals
      .filter((approval) => approval.round === order.purchaseApprovalRound && !approval.approvedAt)
      .map((approval) => approval.approverName);
    result.set(order.id, pending.length ? [...new Set(pending)].join("、") : "—");
  }

  const financeOrderIds = orders.filter((order) => order.status === "PENDING_FINANCE_REVIEW").map((order) => order.id);
  if (financeOrderIds.length) {
    const assigned = await prisma.purchaseOrder.findMany({
      where: { id: { in: financeOrderIds } },
      select: { id: true, reimbursementAccount: { select: { person: { select: { status: true } }, reimbursementUser: { select: { name: true } } } } },
    });
    for (const id of financeOrderIds) result.set(id, "待采购人指定报销员");
    for (const order of assigned) {
      const account = order.reimbursementAccount;
      if (account?.person?.status === "ACTIVE" && account.reimbursementUser) result.set(order.id, account.reimbursementUser.name);
    }
  }
  return result;
}
