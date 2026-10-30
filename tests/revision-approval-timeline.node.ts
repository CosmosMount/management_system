import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { revisionTimelineFixture } from "./helpers/revision-timeline-fixtures";
import { renderTimelineSvg, timelinePages, timelineNodes, timelineAt, timelineSummary } from "../lib/project-management/approvals/timeline-layout";
import { buildProjectApprovalCard } from "../lib/project-management/approvals/card";
import { timelinePageActionSchema } from "../lib/project-management/approvals/timeline-contract";

test("timeline pagination preserves all 200 nodes, history and long titles without guessing correspondences", () => {
  const timeline = revisionTimelineFixture(200);
  timeline.after.nodes[1]!.kind = "REVISION";
  timeline.after.nodes[1]!.title = "完整修订名称".repeat(333);
  const pages = timelinePages(timeline);
  assert.ok(pages.length > 1);
  for (const side of ["before", "after"] as const) {
    const parts = pages.flatMap((page) => page.parts.filter((part) => part.side === side));
    assert.deepEqual([...new Set(parts.map((part) => part.node.id))], timelineNodes(timeline[side]).map((node) => node.id));
    for (const node of timelineNodes(timeline[side])) assert.equal(parts.filter((part) => part.node.id === node.id).flatMap((part) => part.lines).join(""), node.title);
  }
  for (let page = 0; page < pages.length; page++) {
    const svg = renderTimelineSvg(timeline, page);
    const height = Number(svg.match(/height="(\d+)"/)![1]);
    assert.ok(height < 4000, `Page ${page} exceeds the render pixel budget`);
    assert.ok(!svg.includes("…"));
  }
});

test("timeline shares execution dates with the application, preserves planned dates and escapes SVG text", async () => {
  const timeline = revisionTimelineFixture();
  const planned = timeline.before.nodes[0]!.plannedAt;
  assert.equal(timelineAt(timeline.before.nodes[0]!), timeline.before.nodes[0]!.completedAt);
  assert.equal(timeline.before.nodes[0]!.plannedAt, planned);
  timeline.before.nodes[1]!.title = '<script>alert("x")</script>&<image href="https://invalid.test">';
  const svg = renderTimelineSvg(timeline, 0);
  assert.ok(!svg.includes("<script") && !svg.includes("<image"));
  assert.ok(svg.includes("&lt;script&gt;") && svg.includes("实际完成"));
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  assert.ok(png.length < 8 * 1024 * 1024);
  const metadata = await sharp(png).metadata();
  assert.equal(metadata.width, 960);
  assert.ok(metadata.height! < 4000);
  assert.ok(timelineSummary(timeline).includes("延后 2 天"));
  timeline.after.nodes.at(-1)!.plannedAt = new Date(Date.parse(timeline.before.nodes.at(-1)!.plannedAt) + 60_000).toISOString();
  assert.ok(timelineSummary(timeline).includes("延后 1 分钟"));
  timeline.before.plannedStartAt = null;
  assert.ok(renderTimelineSvg(timeline, 0).includes("计划开始时间未记录"));
});

test("revision cards keep image preview, complete text fallback, draft and distinct navigation callbacks", () => {
  const timeline = revisionTimelineFixture(20);
  const cardRef = "00000000-0000-4000-8000-000000000001";
  const input = { id: cardRef, reference: { version: 1 as const, kind: "REVISION" as const, approvalId: cardRef, reviewRound: 2 },
    snapshot: { title: "修订", taskTitle: "测试任务", projectName: "项目", submitterName: "提交人", submittedAt: "2030/1/3", url: "https://example.test/task", details: [], timeline },
    timelineView: { page: 1, viewVersion: 4, imageKey: "image-synthetic" }, commentDraft: "审批意见草稿" };
  const objects = (value: unknown): Record<string, unknown>[] => !value || typeof value !== "object" ? []
    : Array.isArray(value) ? value.flatMap(objects) : [value as Record<string, unknown>, ...Object.values(value).flatMap(objects)];
  const card = buildProjectApprovalCard(input);
  assert.ok(objects(card).some((item) => item.tag === "img" && item.preview === true));
  assert.equal(objects(card).find((item) => item.tag === "input")?.default_value, "审批意见草稿");
  const navigation = objects(card).filter((item) => item.action === "timeline_page");
  assert.equal(navigation.length, 2);
  for (const action of navigation) assert.equal(timelinePageActionSchema.parse(action).viewVersion, 4);
  const fallback = buildProjectApprovalCard({ ...input, timelineView: { page: 1, viewVersion: 4 } });
  assert.ok(JSON.stringify(fallback).includes("图片暂未加载"));
  const closed = buildProjectApprovalCard({ ...input, result: { status: "APPROVED", reviewerName: "审批人", reviewedAt: "2030/1/4", comment: "通过" } });
  assert.equal(objects(closed).filter((item) => item.tag === "form").length, 0);
  assert.ok(objects(closed).some((item) => item.action === "timeline_page"));
  assert.ok(!JSON.stringify(closed).includes("拟定计划尚未生效"));
});
