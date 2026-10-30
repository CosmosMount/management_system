import assert from "node:assert/strict";
import test from "node:test";
import { buildProjectApprovalCard } from "../lib/project-management/approvals/card";
import { approvalActionSchema, type ApprovalReference } from "../lib/project-management/approvals/contract";
import { projectManagementNotificationPayloadSchema } from "../lib/project-management/notifications/contract";

const id = "00000000-0000-4000-8000-000000000001";
const snapshot = { title: "验收", projectName: "", taskTitle: "长任务".repeat(100), submitterName: "提交人", submittedAt: "2026/10/30 12:00", url: "https://example.test/progress/tasks/task", details: [{ label: "证据", value: "<at id=all>用户原文</at>" + "证据".repeat(1000) }] };
function objects(value: unknown): Record<string, unknown>[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(objects);
  const item = value as Record<string, unknown>;
  return [item, ...Object.values(item).flatMap(objects)];
}
for (const kind of ["MILESTONE", "REVISION", "TERMINATION"] as const) {
  test(`${kind} exposes only supported form callbacks with bound references and plain text`, () => {
    const card = buildProjectApprovalCard({ id, reference: { version: 1, kind, approvalId: id, reviewRound: 2 }, snapshot });
    const callbacks = objects(card).filter((value) => value.type === "callback");
    assert.equal(callbacks.length, kind === "REVISION" ? 2 : 3);
    for (const callback of callbacks) assert.equal(approvalActionSchema.parse(callback.value).cardRef, id);
    assert.equal(objects(card).filter((value) => value.form_action_type === "submit").length, callbacks.length);
    assert.ok(objects(card).every((value) => value.tag !== "lark_md"));
    assert.ok(JSON.stringify(card).includes("内容较长，请查看详情"));
    assert.ok(objects(card).some((value) => value.type === "open_url" && value.default_url === snapshot.url));
  });
}
test("processed cards show the real decision and cannot submit another approval", () => {
  const card = buildProjectApprovalCard({ id, reference: { version: 1, kind: "MILESTONE", approvalId: id, reviewRound: 1 }, snapshot,
    result: { status: "REJECTED", reviewerName: "审批人", reviewedAt: "2026/10/30 12:05", comment: "请补充证据" } });
  assert.equal(objects(card).filter((value) => value.type === "callback").length, 0);
  assert.ok(JSON.stringify(card).includes("请补充证据"));
});
test("legacy notifications remain readable; interactive bindings cannot switch domain objects", () => {
  const payload = { payloadVersion: 1, purpose: "approval_request", kind: "milestone_review_submitted", category: "REVIEW", title: "待验收", entityType: "MilestoneReview", entityId: id, taskId: id };
  assert.ok(projectManagementNotificationPayloadSchema.safeParse(payload).success);
  const reference: ApprovalReference = { version: 1, kind: "REVISION", approvalId: id, reviewRound: 1 };
  assert.equal(projectManagementNotificationPayloadSchema.safeParse({ ...payload, approval: { reference, snapshot } }).success, false);
});
