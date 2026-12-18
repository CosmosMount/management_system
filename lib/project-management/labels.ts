import type {
  ProjectManagementNotificationCategory,
  TaskMemberRole,
  TaskNodeStatus,
  TaskNodeType,
  TaskPriority,
  TaskStatus,
} from "@prisma/client";

export const taskStatusLabels: Record<TaskStatus, string> = {
  DRAFT: "草稿",
  ACTIVE: "进行中",
  COMPLETED: "已完成",
  FAILED: "失败结束",
  CANCELLED: "已取消",
  TIMEOUT: "已超时",
  ARCHIVED: "已归档",
};

type StatusTone = "neutral" | "info" | "warning" | "success" | "danger";

/** 任务与节点状态在界面上的语义色，与 Badge 的 tone 变体一一对应。 */
export const taskStatusTones: Record<TaskStatus, StatusTone> = {
  DRAFT: "neutral",
  ACTIVE: "info",
  COMPLETED: "success",
  FAILED: "danger",
  CANCELLED: "neutral",
  TIMEOUT: "danger",
  ARCHIVED: "neutral",
};

export const taskNodeStatusTones: Record<TaskNodeStatus, StatusTone> = {
  PENDING: "neutral",
  ACTIVE: "info",
  COMPLETED: "success",
  REVISED: "warning",
  CANCELLED: "neutral",
};

export const taskPriorityLabels: Record<TaskPriority, string> = {
  CRITICAL: "紧急",
  HIGH: "高",
  MEDIUM: "中",
  LOW: "低",
};

export const taskMemberRoleLabels: Record<TaskMemberRole, string> = {
  OWNER: "负责人",
  PARTICIPANT: "参与人",
};

export const taskNodeTypeLabels: Record<TaskNodeType, string> = {
  MILESTONE: "里程碑",
  REVISION: "计划修订",
  TERMINATION: "Milestone（终点）",
};

export const taskNodeStatusLabels: Record<TaskNodeStatus, string> = {
  PENDING: "待开始",
  ACTIVE: "当前",
  COMPLETED: "已完成",
  REVISED: "已修订",
  CANCELLED: "已取消",
};

export function revisionStatusLabel(status: string) {
  return (
    {
      PENDING_APPROVAL: "待审批",
      REJECTED: "已驳回",
      CANCELLED: "已取消",
      EFFECTIVE: "已生效",
    } as Record<string, string>
  )[status] ?? status;
}

export const notificationCategoryLabels: Record<
  ProjectManagementNotificationCategory,
  string
> = {
  PROJECT: "项目",
  TASK: "任务",
  MILESTONE: "里程碑",
  REVIEW: "验收",
  REVISION: "修订",
  WORK_SEGMENT: "人员投入",
  ACCOUNT_SECURITY: "账号安全",
};

export function formatDateTime(value: string | Date | null | undefined) {
  if (!value) return "未设置";
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Shanghai",
  }).format(date);
}

export function formatDate(value: string | Date | null | undefined) {
  if (!value) return "未设置";
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Shanghai",
  }).format(date);
}
