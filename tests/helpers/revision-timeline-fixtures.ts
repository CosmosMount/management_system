import type { RevisionTimeline, RevisionTimelineNode } from "../../lib/project-management/approvals/timeline-contract";

export function revisionTimelineFixture(count = 3): RevisionTimeline {
  const at = (day: number) => new Date(Date.UTC(2030, 0, day, 1)).toISOString();
  const nodes = (side: string): RevisionTimelineNode[] => Array.from({ length: count }, (_, index) => ({
    id: `${side}-${index}`, kind: index === count - 1 ? "TERMINATION" : "MILESTONE",
    title: index === count - 1 ? "项目交付" : `阶段 ${index + 1}：完成设计、开发及验证`,
    status: index === 0 ? "COMPLETED" : "PENDING", plannedAt: at(index + (side === "before" ? 4 : 6)),
    completedAt: index === 0 ? at(3) : null, carryForward: index === 0,
  }));
  return { version: 1, capturedAt: at(3), revisionAt: at(3),
    before: { id: "before-plan", versionNo: 1, plannedStartAt: at(1), nodes: nodes("before") },
    after: { id: "after-plan", versionNo: 2, plannedStartAt: at(1), nodes: nodes("after") } };
}
