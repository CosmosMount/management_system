import type { UserRoleType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  getAccountAuthorizationContextForOpenId,
  getRequestAccountAuthorizationContextForOpenId,
  getGlobalSuperAdministratorOpenIds,
  isGlobalSuperAdministrator,
  requireGlobalSuperAdministrator,
  type AccountAuthorizationContext,
} from "@/lib/account-authorization";
import type { OrderScope, UserRoleRecord } from "@/lib/permissions-client";

export async function getUserRoles(openId: string): Promise<UserRoleRecord[]> {
  const authorization = await getAccountAuthorizationContextForOpenId(openId);
  return userRolesFromAuthorization(authorization);
}

function userRolesFromAuthorization(
  authorization: AccountAuthorizationContext | null,
): UserRoleRecord[] {
  if (!authorization) return [];
  const records = authorization.reimbursementRoles.map(
    ({ role, team, techGroup }) => ({ role, team, techGroup }),
  );
  if (authorization.isSuperAdministrator) {
    records.push({ role: "SUPER_ADMIN", team: "", techGroup: "" });
  }
  return records;
}

/** 页面与壳层复用同一 RSC 请求的授权；不用于 mutation 的权限复核。 */
export async function getRequestUserRoles(
  openId: string,
): Promise<UserRoleRecord[]> {
  return userRolesFromAuthorization(
    await getRequestAccountAuthorizationContextForOpenId(openId),
  );
}

export async function isRequestSuperAdmin(openId: string): Promise<boolean> {
  const authorization = await getRequestAccountAuthorizationContextForOpenId(openId);
  return authorization?.isSuperAdministrator ?? false;
}

export async function isSuperAdmin(openId: string): Promise<boolean> {
  return isGlobalSuperAdministrator(openId);
}

export async function requireSuperAdmin() {
  const { session } = await requireGlobalSuperAdministrator();
  return session;
}

export async function getOpenIdsByRole(
  role: UserRoleType,
  order: OrderScope,
): Promise<string[]> {
  const [openIds] = await getOpenIdsByRoleScopes([{ role, ...order }]);
  return openIds ?? [];
}

type RoleScope = OrderScope & { role: UserRoleType };

function normalizeRoleScope({ role, team, techGroup }: RoleScope): RoleScope | null {
  const where: RoleScope = { role, team: "", techGroup: "" };

  if (role === "TEAM_ADMIN" || role === "FINANCE") {
    if (!team) return null;
    where.team = team;
  } else if (role === "TECH_GROUP_ADMIN" || role === "TEACHER") {
    if (!techGroup) return null;
    where.techGroup = techGroup;
  }
  return where;
}

function roleScopeKey(scope: RoleScope): string {
  return JSON.stringify([scope.role, scope.team, scope.techGroup]);
}

/** 同一请求批量读取多个角色范围，返回顺序与 scopes 一致。 */
export async function getOpenIdsByRoleScopes(
  scopes: RoleScope[],
): Promise<string[][]> {
  const normalized = scopes.map(normalizeRoleScope);
  const roleScopes = [...new Map(
    normalized.flatMap((scope) =>
      scope && scope.role !== "SUPER_ADMIN"
        ? [[roleScopeKey(scope), scope] as const]
        : [],
    ),
  ).values()];

  const [records, superAdminOpenIds] = await Promise.all([
    roleScopes.length > 0
      ? prisma.userRole.findMany({
          where: {
            OR: roleScopes,
            revokedAt: null,
            account: { person: { is: { status: "ACTIVE" } } },
          },
          select: {
            role: true,
            team: true,
            techGroup: true,
            account: {
              select: {
                identities: {
                  where: {
                    provider: "FEISHU",
                    tenantId: "default",
                    openId: { not: null },
                  },
                  select: { openId: true },
                },
              },
            },
          },
        })
      : [],
    normalized.some((scope) => scope?.role === "SUPER_ADMIN")
      ? getGlobalSuperAdministratorOpenIds()
      : [],
  ]);
  const openIdsByScope = new Map<string, Set<string>>();
  for (const record of records) {
    const key = roleScopeKey(record);
    const openIds = openIdsByScope.get(key) ?? new Set<string>();
    for (const identity of record.account?.identities ?? []) {
      if (identity.openId) openIds.add(identity.openId);
    }
    openIdsByScope.set(key, openIds);
  }
  return normalized.map((scope) => {
    if (!scope) return [];
    if (scope.role === "SUPER_ADMIN") return [...superAdminOpenIds];
    return [...(openIdsByScope.get(roleScopeKey(scope)) ?? [])];
  });
}

export {
  canApproveOrder,
  canConfirmReimbursement,
  canEditDraftOrder,
  canEditProcurementOrder,
  canNotifyProcurementApprover,
  canWithdrawProcurementOrder,
  canRejectProcurement,
  canRejectProcurementOrder,
  canRequestApplicantResubmit,
  canRemoveApplicantInvoices,
  canSupplementApplicantDocs,
  canUploadApplicantDocs,
  canUploadFinanceScreenshot,
  canViewReimbursementAttachments,
  formatRoleLabel,
  getStatusTransition,
  isOrderInitiator,
  isSuperAdmin as isSuperAdminClient,
  roleLabels,
  statusLabels,
} from "@/lib/permissions-client";
export type { OrderScope, UserRoleRecord } from "@/lib/permissions-client";
