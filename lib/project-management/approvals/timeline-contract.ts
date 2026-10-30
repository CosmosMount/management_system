import { z } from "zod";

const instant = z.string().datetime({ offset: true });
const timelineNodeSchema = z.object({
  id: z.string(),
  kind: z.enum(["MILESTONE", "REVISION", "TERMINATION"]),
  title: z.string().max(4000),
  status: z.string(),
  plannedAt: instant,
  completedAt: instant.nullable(),
  carryForward: z.boolean(),
});
const timelinePlanSchema = z.object({
  id: z.string(), versionNo: z.number().int(), plannedStartAt: instant.nullable(),
  nodes: z.array(timelineNodeSchema).max(5000),
});

export const revisionTimelineSchema = z.object({
  version: z.literal(1), capturedAt: instant, revisionAt: instant,
  before: timelinePlanSchema, after: timelinePlanSchema,
});
export type RevisionTimeline = z.infer<typeof revisionTimelineSchema>;
export type RevisionTimelineNode = RevisionTimeline["before"]["nodes"][number];

export const timelinePageActionSchema = z.object({
  domain: z.literal("project-management"), version: z.literal(1),
  action: z.literal("timeline_page"), cardRef: z.string().uuid(),
  page: z.number().int().min(0),
  viewVersion: z.number().int().min(0),
}).strict();
