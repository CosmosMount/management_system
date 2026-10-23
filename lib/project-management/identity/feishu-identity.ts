import type { Account, AccountIdentity, Person, User } from "@prisma/client";
import type { Prisma } from "@prisma/client";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { createDomainAuditEventTx } from "@/lib/project-management/audit";
import {
  DEFAULT_TENANT_ID,
  FEISHU_PROVIDER,
  normalizeOptional,
  stableIdentityHash,
} from "@/lib/project-management/identity/identity-support";
import {
  ProjectManagementIdentityError,
  type ProjectManagementIdentityInput,
  type ResolvedProjectManagementIdentity,
} from "@/lib/project-management/identity/identity-types";

type PrismaClientLike = Prisma.TransactionClient | typeof prisma;

type IdentityWithAccount = AccountIdentity & {
  account: Account & { person: Person | null };
};

export function projectManagementFeishuProviderSubject(input: {
  openId: string;
  unionId?: string | null;
}): string {
  const openId = normalizeOptional(input.openId);
  if (!openId) {
    throw new ProjectManagementIdentityError(
      "VALIDATION_ERROR",
      "飞书 openId 不能为空",
    );
  }
  const unionId = normalizeOptional(input.unionId);
  return unionId ?? `open:${openId}`;
}

function identityMetadata(input: { unionId?: string | null }) {
  return {
    source: "feishu",
    subjectKind: normalizeOptional(input.unionId) ? "unionId" : "openId",
  };
}

/**
 * 已完整绑定的日常请求只读身份。任何缺项、身份升级/轮换或冲突都交回
 * 原事务解析器，使首次绑定、冲突审计和登录同步保持同一套规则。
 * 用户名/头像以登录、通讯录同步结果为准，不用旧 session 覆盖当前资料。
 */
export async function readEstablishedFeishuIdentityForUser(
  input: ProjectManagementIdentityInput,
): Promise<ResolvedProjectManagementIdentity | null> {
  const openId = normalizeOptional(input.openId);
  if (!openId) return null;
  const unionId = normalizeOptional(input.unionId);
  const identities = await prisma.accountIdentity.findMany({
    where: {
      provider: FEISHU_PROVIDER,
      tenantId: DEFAULT_TENANT_ID,
      OR: [
        { providerSubject: projectManagementFeishuProviderSubject({ openId, unionId }) },
        { openId },
        ...(unionId ? [{ unionId }] : []),
      ],
    },
    include: { account: { include: { person: true, reimbursementUser: true } } },
  });
  if (identities.length !== 1) return null;
  const identity = identities[0]!;
  const { account } = identity;
  const { person, reimbursementUser } = account;
  const effectiveUnionId = unionId ?? identity.unionId;
  if (
    !person ||
    !reimbursementUser ||
    identity.openId !== openId ||
    identity.unionId !== effectiveUnionId ||
    identity.providerSubject !== projectManagementFeishuProviderSubject({
      openId,
      unionId: effectiveUnionId,
    }) ||
    reimbursementUser.openId !== openId ||
    reimbursementUser.unionId !== effectiveUnionId
  ) {
    return null;
  }
  // User 的 accountId/openId/unionId 均唯一；映射完全一致时不存在另一个
  // 候选报销用户。停用 Person 仍返回，由 actor 显式移除权限，不重新激活。
  return {
    account,
    identity,
    person,
    reimbursementUser,
    created: false,
    reimbursementUserCreated: false,
  };
}

export async function resolveFeishuIdentityForUser(
  input: ProjectManagementIdentityInput,
): Promise<ResolvedProjectManagementIdentity> {
  try {
    return await prisma.$transaction((tx) =>
      resolveFeishuIdentityForUserTx(tx, input),
    );
  } catch (error) {
    if (
      error instanceof ProjectManagementIdentityError &&
      error.code === "IDENTITY_CONFLICT"
    ) {
      await recordIdentityConflictAudit(input, error.message);
    }
    throw error;
  }
}

export async function resolveFeishuIdentityForUserTx(
  tx: Prisma.TransactionClient,
  input: ProjectManagementIdentityInput,
): Promise<ResolvedProjectManagementIdentity> {
  const openId = normalizeOptional(input.openId);
  if (!openId) {
    throw new ProjectManagementIdentityError(
      "VALIDATION_ERROR",
      "飞书 openId 不能为空",
    );
  }
  const unionId = normalizeOptional(input.unionId);
  const requestedProviderSubject = projectManagementFeishuProviderSubject({
    openId,
    unionId,
  });
  const displayName = normalizeOptional(input.name) ?? "未知用户";
  const avatar = normalizeOptional(input.avatar);

  const subjectIdentity = await findIdentity(tx, {
    providerSubject: requestedProviderSubject,
  });
  const openIdentity = await findIdentity(tx, { openId });
  const unionIdentity = unionId
    ? await findIdentity(tx, { unionId })
    : null;
  const openUser = await tx.user.findUnique({ where: { openId } });
  const unionUser = unionId
    ? await tx.user.findUnique({ where: { unionId } })
    : null;
  const identities = [subjectIdentity, openIdentity, unionIdentity].filter(
    (identity): identity is IdentityWithAccount => identity !== null,
  );
  const candidateUsers = [openUser, unionUser].filter(
    (user): user is User => user !== null,
  );
  const candidateUserIds = new Set(candidateUsers.map((user) => user.id));
  if (candidateUserIds.size > 1) {
    throw new ProjectManagementIdentityError(
      "IDENTITY_CONFLICT",
      "飞书报销用户身份存在冲突，请联系管理员处理",
    );
  }
  const accountIds = new Set([
    ...identities.map((identity) => identity.accountId),
    ...candidateUsers.flatMap((user) =>
      user.accountId ? [user.accountId] : [],
    ),
  ]);
  if (accountIds.size > 1) {
    throw new ProjectManagementIdentityError(
      "IDENTITY_CONFLICT",
      "飞书身份已关联多个项目管理账号，请联系管理员处理",
    );
  }
  const identityIds = new Set(identities.map((identity) => identity.id));
  if (identityIds.size > 1) {
    throw new ProjectManagementIdentityError(
      "IDENTITY_CONFLICT",
      "飞书身份存在重复映射，请联系管理员处理",
    );
  }

  const existing = subjectIdentity ?? unionIdentity ?? openIdentity;
  if (existing) {
    const effectiveUnionId = unionId ?? existing.unionId;
    const providerSubject = projectManagementFeishuProviderSubject({
      openId,
      unionId: effectiveUnionId,
    });
    const identity = await tx.accountIdentity.update({
      where: { id: existing.id },
      data: {
        providerSubject,
        openId,
        unionId: effectiveUnionId,
        metadata: identityMetadata({ unionId: effectiveUnionId }),
      },
      include: { account: { include: { person: true } } },
    });
    const account = await tx.account.update({
      where: { id: identity.accountId },
      data: { lastLoginAt: new Date() },
    });
    const person =
      identity.account.person ??
      (await tx.person.create({
        data: {
          accountId: identity.accountId,
          displayName,
          avatar,
          status: "ACTIVE",
        },
      }));

    if (
      person.displayName !== displayName ||
      (person.avatar ?? null) !== avatar
    ) {
      await tx.person.update({
        where: { id: person.id },
        data: { displayName, avatar },
      });
    }

    const reimbursementUser = await reconcileReimbursementUserTx(tx, {
      accountId: account.id,
      openId,
      unionId: effectiveUnionId,
      displayName,
      avatar,
    });
    return {
      account,
      identity,
      person: { ...person, displayName, avatar },
      reimbursementUser: reimbursementUser.user,
      created: false,
      reimbursementUserCreated: reimbursementUser.created,
    };
  }

  const existingAccountId = [...accountIds][0];
  const account = existingAccountId
    ? await tx.account.update({
        where: { id: existingAccountId },
        data: { lastLoginAt: new Date() },
      })
    : await tx.account.create({
        data: {
          lastLoginAt: new Date(),
        },
      });
  const identity = await tx.accountIdentity.create({
    data: {
      accountId: account.id,
      provider: FEISHU_PROVIDER,
      providerSubject: requestedProviderSubject,
      tenantId: DEFAULT_TENANT_ID,
      openId,
      unionId,
      metadata: identityMetadata({ unionId }),
    },
  });
  const existingPerson = await tx.person.findUnique({
    where: { accountId: account.id },
  });
  const person = existingPerson
    ? await tx.person.update({
        where: { id: existingPerson.id },
        data: { displayName, avatar },
      })
    : await tx.person.create({
        data: {
          accountId: account.id,
          displayName,
          avatar,
          status: "ACTIVE",
        },
      });
  const reimbursementUser = await reconcileReimbursementUserTx(tx, {
    accountId: account.id,
    openId,
    unionId,
    displayName,
    avatar,
  });
  if (!identity || !person) {
    throw new ProjectManagementIdentityError(
      "IDENTITY_CONFLICT",
      "项目管理身份初始化失败，请联系管理员处理",
    );
  }
  return {
    account,
    identity,
    person,
    reimbursementUser: reimbursementUser.user,
    created: true,
    reimbursementUserCreated: reimbursementUser.created,
  };
}

async function reconcileReimbursementUserTx(
  tx: Prisma.TransactionClient,
  input: {
    accountId: string;
    openId: string;
    unionId: string | null;
    displayName: string;
    avatar: string | null;
  },
): Promise<{ user: User; created: boolean }> {
  const accountUser = await tx.user.findUnique({
    where: { accountId: input.accountId },
  });
  const openUser = await tx.user.findUnique({
    where: { openId: input.openId },
  });
  const unionUser = input.unionId
    ? await tx.user.findUnique({ where: { unionId: input.unionId } })
    : null;
  const candidates = [accountUser, unionUser, openUser].filter(
    (user): user is User => user !== null,
  );
  const userIds = new Set(candidates.map((user) => user.id));
  if (
    userIds.size > 1 ||
    candidates.some(
      (user) => user.accountId && user.accountId !== input.accountId,
    )
  ) {
    throw new ProjectManagementIdentityError(
      "IDENTITY_CONFLICT",
      "飞书身份与报销用户关联冲突，请联系管理员处理",
    );
  }
  const existing = accountUser ?? unionUser ?? openUser;
  if (existing) {
    return {
      user: await tx.user.update({
        where: { id: existing.id },
        data: {
          accountId: input.accountId,
          openId: input.openId,
          unionId: input.unionId ?? undefined,
          name: input.displayName,
          avatar: input.avatar,
        },
      }),
      created: false,
    };
  }
  return {
    user: await tx.user.create({
      data: {
        accountId: input.accountId,
        openId: input.openId,
        unionId: input.unionId,
        name: input.displayName,
        avatar: input.avatar,
      },
    }),
    created: true,
  };
}

async function findIdentity(
  client: PrismaClientLike,
  where:
    | { providerSubject: string }
    | { openId: string }
    | { unionId: string },
): Promise<IdentityWithAccount | null> {
  return client.accountIdentity.findFirst({
    where: {
      provider: FEISHU_PROVIDER,
      tenantId: DEFAULT_TENANT_ID,
      ...where,
    },
    include: { account: { include: { person: true } } },
  });
}

export async function recordIdentityConflictAudit(
  input: ProjectManagementIdentityInput,
  reason: string,
) {
  const openId = normalizeOptional(input.openId);
  const unionId = normalizeOptional(input.unionId);
  if (!openId) return;
  const providerSubject = projectManagementFeishuProviderSubject({
    openId,
    unionId,
  });
  const subjectHash = stableIdentityHash(
    `${FEISHU_PROVIDER}:${DEFAULT_TENANT_ID}:${providerSubject}`,
  );

  try {
    await prisma.$transaction((tx) =>
      createDomainAuditEventTx(tx, {
        action: "pm.identity.conflict",
        entityType: "AccountIdentity",
        entityId: subjectHash,
        before: {
          provider: FEISHU_PROVIDER,
          tenantId: DEFAULT_TENANT_ID,
          subjectHash,
          openIdHash: stableIdentityHash(openId),
          unionIdHash: unionId ? stableIdentityHash(unionId) : null,
        },
        after: { status: "ADMIN_REVIEW_REQUIRED" },
        reason,
        source: "SYSTEM",
      }),
    );
  } catch (auditError) {
    logger.error("project_management.identity.conflict_audit.failed", {
      module: "project-management",
      action: "recordIdentityConflictAudit",
      entityType: "AccountIdentity",
      entityId: subjectHash,
      result: "failure",
      error: auditError,
    });
  }
}
