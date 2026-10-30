import { z } from "zod";
import { revisionTimelineSchema } from "./timeline-contract";

export const approvalReferenceSchema = z.object({
  version: z.literal(1),
  kind: z.enum(["MILESTONE", "REVISION", "TERMINATION"]),
  approvalId: z.string().uuid(),
  reviewRound: z.number().int().positive(),
}).strict();
export type ApprovalReference = z.infer<typeof approvalReferenceSchema>;

export const approvalActionSchema = z.object({
  domain: z.literal("project-management"),
  version: z.literal(1),
  cardRef: z.string().uuid(),
  decision: z.enum(["APPROVED", "REJECTED", "REVISION_REQUIRED"]),
  requestKey: z.string().min(1).max(160),
}).strict();
export const approvalCommentSchema = z.string().trim().max(2000, "审批意见不能超过 2000 字");

export const approvalSnapshotSchema = z.object({
  title: z.string(),
  projectName: z.string(),
  taskTitle: z.string(),
  submitterName: z.string(),
  submittedAt: z.string(),
  url: z.string().url(),
  details: z.array(z.object({ label: z.string(), value: z.string() })),
  timeline: revisionTimelineSchema.optional(),
});
export type ApprovalSnapshot = z.infer<typeof approvalSnapshotSchema>;
export const approvalResultSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED", "REVISION_REQUIRED", "CANCELLED", "EXPIRED"]),
  reviewerName: z.string(),
  reviewedAt: z.string(),
  comment: z.string(),
});
export type ApprovalResult = z.infer<typeof approvalResultSchema>;
export type ApprovalExecutionContext = { source: "WEB" | "FEISHU"; requestId?: string };

export const APPROVAL_TIMELINE_CHANNEL = "project-management-timeline";
export const APPROVAL_CARD_SYNC_CHANNEL = "project-management-card-sync";
export const approvalKindLabels = { MILESTONE: "里程碑验收", REVISION: "计划修订", TERMINATION: "任务结束" };
export const approvalDecisionLabels = { APPROVED: "通过", REJECTED: "驳回", REVISION_REQUIRED: "要求修订", CANCELLED: "已取消", EXPIRED: "已失效" };

export function decodeCardValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value) as unknown; } catch { return null; }
}
