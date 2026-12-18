import type { OrderStatus, PurchaseOrder, UserRoleType } from "@prisma/client";
import { groupOrderAttachments, hasReimbursementAttachments } from "@/lib/order-attachments";

export type UserRoleRecord = {
  role: UserRoleType;
  team: string;
  techGroup: string;
};

export type OrderScope = {
  reimbursementOpenId?: string | null;
  team: string;
  techGroup: string;
};

export function getStatusTransition(status: OrderStatus) {
  const statusTransitions: Partial<
    Record<OrderStatus, { role: UserRoleType; next: OrderStatus }>
  > = {
    TEACHER_REVIEW: { role: "TEACHER", next: "PURCHASE_APPROVED" },
  };
  return statusTransitions[status] ?? null;
}

function roleMatchesOrder(
  record: UserRoleRecord,
  requiredRole: UserRoleType,
  order: OrderScope,
): boolean {
  if (record.role !== requiredRole) return false;
  if (requiredRole === "TEAM_ADMIN" || requiredRole === "FINANCE") {
    return record.team === order.team;
  }
  if (
    requiredRole === "TECH_GROUP_ADMIN" ||
    requiredRole === "TEACHER"
  ) {
    return record.techGroup === order.techGroup;
  }
  return record.team === "" && record.techGroup === "";
}

export function canApproveOrder(
  status: OrderStatus,
  userRoles: UserRoleRecord[],
  order: OrderScope,
): boolean {
  if (status === "REJECTED" || status === "COMPLETED" || status === "DRAFT" || status === "REIMBURSEMENT_CLOSED") {
    return false;
  }
  if (status === "MANAGEMENT_REVIEW") return userRoles.some((r) => ["TECH_GROUP_ADMIN", "TEAM_CAPTAIN", "PROJECT_MANAGER", "OPERATIONS_MANAGER"].includes(r.role));

  const transition = getStatusTransition(status);
  if (!transition) return false;
  return userRoles.some((r) =>
    roleMatchesOrder(r, transition.role, order),
  );
}

export function isOrderInitiator(
  userOpenId: string | undefined,
  initiatorOpenId: string,
): boolean {
  return !!userOpenId && userOpenId === initiatorOpenId;
}

export function canEditDraftOrder(
  status: OrderStatus,
  userOpenId: string | undefined,
  initiatorOpenId: string,
): boolean {
  return status === "DRAFT" && isOrderInitiator(userOpenId, initiatorOpenId);
}

export function canWithdrawProcurementOrder(
  order: Pick<PurchaseOrder, "status" | "isWorkshopFee" | "rejectedAt" | "invoicePaths" | "invoicePath" | "listDocPath" | "screenshotPath"> & {
    initiator: { openId: string };
  },
  userOpenId: string | undefined,
): boolean {
  if (order.isWorkshopFee || !isOrderInitiator(userOpenId, order.initiator.openId)) return false;
  if (order.status === "PENDING_APPLICANT_DOCS") {
    return !order.rejectedAt && !hasReimbursementAttachments(groupOrderAttachments(order));
  }
  return order.status === "MANAGEMENT_REVIEW" || order.status === "TEACHER_REVIEW" || order.status === "PURCHASE_APPROVED";
}

export function canUploadApplicantDocs(
  status: OrderStatus,
  userOpenId: string | undefined,
  initiatorOpenId: string,
): boolean {
  return (
    status === "PENDING_APPLICANT_DOCS" &&
    isOrderInitiator(userOpenId, initiatorOpenId)
  );
}

/** 报销员处理完成前，采购人可在保存凭证时删除已上传发票。 */
export function canRemoveApplicantInvoices(
  status: OrderStatus,
  userOpenId: string | undefined,
  initiatorOpenId: string,
): boolean {
  return (
    (status === "PENDING_APPLICANT_DOCS" || status === "PENDING_FINANCE_REVIEW") &&
    isOrderInitiator(userOpenId, initiatorOpenId)
  );
}

/** 报销审核/待确认阶段：采购人可修改凭证、补充发票，不推进也不回退状态 */
export function canSupplementApplicantDocs(
  status: OrderStatus,
  userOpenId: string | undefined,
  initiatorOpenId: string,
): boolean {
  return (
    (status === "PENDING_FINANCE_REVIEW" ||
      status === "PENDING_APPLICANT_CONFIRM") &&
    isOrderInitiator(userOpenId, initiatorOpenId)
  );
}

export function canUploadFinanceScreenshot(
  status: OrderStatus,
  _userRoles: UserRoleRecord[],
  order: OrderScope,
  userOpenId?: string,
): boolean {
  return status === "PENDING_FINANCE_REVIEW" &&
    !!userOpenId && userOpenId === order.reimbursementOpenId;
}

export function canConfirmReimbursement(
  status: OrderStatus,
  userOpenId: string | undefined,
  initiatorOpenId: string,
): boolean {
  return (
    status === "PENDING_APPLICANT_CONFIRM" &&
    isOrderInitiator(userOpenId, initiatorOpenId)
  );
}

/**
 * 催促当前环节处理人：
 * - 管理/老师/报销审核：采购人或超级管理员催促审批人
 * - 待上传凭证：报销员或超级管理员催促采购人
 */
export function canNotifyProcurementApprover(
  status: OrderStatus,
  userOpenId: string | undefined,
  initiatorOpenId: string,
  userRoles: UserRoleRecord[] = [],
  order: OrderScope = { team: "", techGroup: "" },
): boolean {
  if (status === "PENDING_APPLICANT_DOCS") {
    if (isSuperAdmin(userRoles)) return true;
    return !!userOpenId && userOpenId === order.reimbursementOpenId;
  }

  const remindableStatuses: OrderStatus[] = [
    "MANAGEMENT_REVIEW",
    "TEACHER_REVIEW",
    "PENDING_FINANCE_REVIEW",
  ];
  if (!remindableStatuses.includes(status)) {
    return false;
  }
  return (
    isOrderInitiator(userOpenId, initiatorOpenId) ||
    isSuperAdmin(userRoles)
  );
}

/** 报销相关附件：采购人、采购人指定的报销员、超级管理员可查看 */
export function canViewReimbursementAttachments(
  status: OrderStatus,
  userRoles: UserRoleRecord[],
  order: OrderScope,
  userOpenId: string | undefined,
  initiatorOpenId: string,
): boolean {
  const financeStages: OrderStatus[] = [
    "PENDING_FINANCE_REVIEW",
    "PENDING_APPLICANT_CONFIRM",
    "COMPLETED",
    "REIMBURSEMENT_CLOSED",
  ];
  if (!financeStages.includes(status)) {
    return isOrderInitiator(userOpenId, initiatorOpenId);
  }
  if (isOrderInitiator(userOpenId, initiatorOpenId)) return true;
  if (isSuperAdmin(userRoles)) return true;
  return !!userOpenId && userOpenId === order.reimbursementOpenId;
}

export function isSuperAdmin(userRoles: UserRoleRecord[]): boolean {
  return userRoles.some((r) => r.role === "SUPER_ADMIN");
}

/** 采购审批阶段（管理/老师）是否可驳回 */
export function canRejectProcurement(
  status: OrderStatus,
  userRoles: UserRoleRecord[],
  order: OrderScope,
): boolean {
  if (isSuperAdmin(userRoles)) {
    return status === "MANAGEMENT_REVIEW" || status === "TEACHER_REVIEW";
  }
  if (status === "MANAGEMENT_REVIEW") {
    return userRoles.some((r) => ["TECH_GROUP_ADMIN", "TEAM_CAPTAIN", "PROJECT_MANAGER", "OPERATIONS_MANAGER"].includes(r.role));
  }
  if (status === "TEACHER_REVIEW") {
    return userRoles.some(
      (r) => r.role === "TEACHER" && r.techGroup === order.techGroup,
    );
  }
  return false;
}

/** 各审批环节是否可驳回（含报销员退回凭证） */
export function canRejectProcurementOrder(
  status: OrderStatus,
  userRoles: UserRoleRecord[],
  order: OrderScope,
  userOpenId?: string,
): boolean {
  return (
    canRejectProcurement(status, userRoles, order) ||
    canRequestApplicantResubmit(status, userRoles, order, userOpenId)
  );
}

/** 报销员要求采购人重新提交凭证 */
export function canRequestApplicantResubmit(
  status: OrderStatus,
  _userRoles: UserRoleRecord[],
  order: OrderScope,
  userOpenId?: string,
): boolean {
  return status === "PENDING_FINANCE_REVIEW" &&
    !!userOpenId && userOpenId === order.reimbursementOpenId;
}

export const statusLabels: Record<OrderStatus, string> = {
  DRAFT: "草稿",
  MANAGEMENT_REVIEW: "采购联合审核",
  TEACHER_REVIEW: "老师审核",
  PURCHASE_APPROVED: "采购已通过·待发起报销",
  PENDING_APPLICANT_DOCS: "待申请人上传凭证",
  PENDING_FINANCE_REVIEW: "待报销员处理",
  PENDING_APPLICANT_CONFIRM: "待采购人确认收款",
  COMPLETED: "已完成",
  REJECTED: "已驳回",
  REIMBURSEMENT_CLOSED: "报销已关闭",
};

/** 订单状态在界面上的语义色，与 Badge 的 tone 变体一一对应。 */
export const statusTones: Record<
  OrderStatus,
  "neutral" | "info" | "warning" | "success" | "danger"
> = {
  DRAFT: "neutral",
  MANAGEMENT_REVIEW: "info",
  TEACHER_REVIEW: "info",
  PURCHASE_APPROVED: "warning",
  PENDING_APPLICANT_DOCS: "warning",
  PENDING_FINANCE_REVIEW: "warning",
  PENDING_APPLICANT_CONFIRM: "warning",
  COMPLETED: "success",
  REJECTED: "danger",
  REIMBURSEMENT_CLOSED: "neutral",
};

export const roleLabels: Record<UserRoleType, string> = {
  SUPER_ADMIN: "超级管理员",
  TEAM_ADMIN: "车组组长",
  TECH_GROUP_ADMIN: "技术组组长",
  TEACHER: "指导老师",
  FINANCE: "报销员",
  TEAM_CAPTAIN: "队长",
  PROJECT_MANAGER: "项目管理",
  OPERATIONS_MANAGER: "运营经理",
};

/** 订单处于该状态时，应私信通知的审批角色（管理审核单独处理） */
export const statusApproverRole: Partial<Record<OrderStatus, UserRoleType>> = {
  TEACHER_REVIEW: "TEACHER",
};

export function formatRoleLabel(record: UserRoleRecord): string {
  const base = roleLabels[record.role];
  if (
    (record.role === "TECH_GROUP_ADMIN" || record.role === "TEACHER") &&
    record.techGroup?.trim()
  ) {
    return `${base}（${record.techGroup}）`;
  }
  if (record.team?.trim()) {
    return `${base}（${record.team}）`;
  }
  return base;
}
