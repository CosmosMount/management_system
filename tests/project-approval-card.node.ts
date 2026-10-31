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
  test(`${kind} exposes supported form callbacks and a compact reimbursement-style action row`, () => {
    const card = buildProjectApprovalCard({ id, reference: { version: 1, kind, approvalId: id, reviewRound: 2 }, snapshot });
    const callbacks = objects(card).filter((value) => value.type === "callback");
    assert.equal(callbacks.length, kind === "REVISION" ? 2 : 3);
    for (const callback of callbacks) assert.equal(approvalActionSchema.parse(callback.value).cardRef, id);
    assert.equal(objects(card).filter((value) => value.form_action_type === "submit").length, callbacks.length);
    const commentInput = objects(card).find((value) => value.tag === "input" && value.name === "approval_comment");
    assert.equal(commentInput?.max_length, 1000, "CardKit rejects input limits above 1000 with code 11310");
    assert.equal(commentInput?.rows, 2);
    const form = objects(card).find((value) => value.tag === "form");
    const actionRow = objects(form).find((value) => value.tag === "column_set");
    assert.equal(actionRow?.flex_mode, "flow");
    assert.ok(objects(actionRow).some((value) => value.type === "open_url" && value.default_url === snapshot.url));
    assert.equal(objects(card).find((value) => value.name === "pm_rejected")?.type, "danger");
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
test("formatted summaries escape user markup while plan table cells preserve plain-text values", () => {
  const unsafe = '<at id=all>全员</at> **伪造状态** [跳转](https://example.test/)';
  const before = "节点乙：2026/11/1 09:00\n节点甲：2026/11/2 09:00";
  const after = "节点甲：2026/11/3 09:00";
  const card = buildProjectApprovalCard({ id, reference: { version: 1, kind: "REVISION", approvalId: id, reviewRound: 1 },
    snapshot: { ...snapshot, taskTitle: unsafe, projectName: unsafe, submitterName: unsafe,
      details: [{ label: "修订内容", value: unsafe }, { label: "原计划", value: before }, { label: "拟定计划", value: after }] }, notice: unsafe });
  const markdown = objects(card).filter((value) => value.tag === "markdown").map((value) => String(value.content)).join("\n");
  assert.ok(markdown.includes("**任务**："));
  assert.ok(markdown.includes("&lt;at id=all&gt;"));
  assert.ok(markdown.includes("\\*\\*伪造状态\\*\\*"));
  assert.ok(markdown.includes("\\[跳转\\]\\("));
  assert.ok(!markdown.includes("<at") && !markdown.includes("**伪造状态**"));
  const table = objects(card).find((value) => value.tag === "table");
  assert.deepEqual(table?.rows, [{ plan: "修订前", nodes: before }, { plan: "修订后", nodes: after }]);
  assert.ok(objects(table).filter((value) => "data_type" in value).every((value) => value.data_type === "text"));
  assert.ok(!markdown.includes(before) && !markdown.includes(after));
});
test("result comments cannot inject card formatting or revive the approval form", () => {
  const card = buildProjectApprovalCard({ id, reference: { version: 1, kind: "TERMINATION", approvalId: id, reviewRound: 1 }, snapshot,
    result: { status: "REVISION_REQUIRED", reviewerName: "<at id=all>名称</at>", reviewedAt: "", comment: "**通过** [操作](https://example.test/)" }, notice: "不应覆盖终态" });
  const markdown = objects(card).filter((value) => value.tag === "markdown").map((value) => String(value.content)).join("\n");
  assert.ok(markdown.includes("**处理结果**：要求修订"));
  assert.ok(markdown.includes("\\*\\*通过\\*\\*"));
  assert.ok(!markdown.includes("<at") && !markdown.includes("不应覆盖终态"));
  assert.equal(objects(card).filter((value) => value.tag === "form").length, 0);
});
test("legacy notifications remain readable; interactive bindings cannot switch domain objects", () => {
  const payload = { payloadVersion: 1, purpose: "approval_request", kind: "milestone_review_submitted", category: "REVIEW", title: "待验收", entityType: "MilestoneReview", entityId: id, taskId: id };
  assert.ok(projectManagementNotificationPayloadSchema.safeParse(payload).success);
  const reference: ApprovalReference = { version: 1, kind: "REVISION", approvalId: id, reviewRound: 1 };
  assert.equal(projectManagementNotificationPayloadSchema.safeParse({ ...payload, approval: { reference, snapshot } }).success, false);
});
