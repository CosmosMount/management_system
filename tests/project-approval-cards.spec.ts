// @playwright-project node-db
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";
import { createTaskDraft, activateTask, createRevision, reviseRejectedRevision, rejectRevision, approveRevision, cancelRevision, submitMilestoneForReview, reviewMilestone, submitTerminationForReview } from "../lib/project-management/application/lifecycle-service";
import { actor, createAccountPerson, currentPlan, grantRole, milestoneInput, taskDraftInput, terminationInput } from "./helpers/project-management-plan-mutation-fixtures";
import { projectManagementNotificationChannel } from "../lib/notification-channels/project-management";
import { projectApprovalTimelineChannel } from "../lib/notification-channels/project-management-timeline";
import { projectApprovalCardSyncChannel } from "../lib/notification-channels/project-management-approval";
import { handleFeishuCardAction } from "../lib/feishu-card-action-handler";
import { drainProjectApprovalCommands } from "../lib/project-management/approvals/commands";
import { type ApprovalReference, type ApprovalSnapshot } from "../lib/project-management/approvals/contract";
import { cachedTimelineImage, prepareTimelineImage } from "../lib/project-management/approvals/timeline-assets";

test.describe.configure({ mode: "serial" });
const originalFetch = globalThis.fetch;
const envKeys = ["NOTIFICATION_DELIVERY_DISABLED", "FEISHU_APP_ID", "FEISHU_APP_SECRET", "FEISHU_APPROVAL_APP_ID", "FEISHU_APPROVAL_APP_SECRET", "FEISHU_NOTIFICATION_APP_ID", "FEISHU_NOTIFICATION_APP_SECRET", "FEISHU_DIRECT_MESSAGE_ALLOWED_OPEN_IDS", "FEISHU_DIRECT_MESSAGE_ALLOWED_UNION_IDS", "FEISHU_DIRECT_MESSAGE_ALLOWED_NAMES"] as const;
const originalEnv: Record<string, string | undefined> = {};
test.beforeAll(() => { for (const key of envKeys) originalEnv[key] = process.env[key]; });
let requests: Array<{ url: string; body: Record<string, unknown> }>;
let failUpdate = false;
let failSend = false;
let unavailable = false;
let failImage = false;
test.beforeEach(() => {
  requests = []; failUpdate = false; failSend = false; unavailable = false; failImage = false;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body instanceof FormData ? {} : JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    requests.push({ url, body });
    const response = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
    if (url.includes("/im/v1/images")) {
      if (failImage) { failImage = false; return response({ code: 500, msg: "synthetic upload failure" }); }
      return response({ code: 0, data: { image_key: `synthetic-image-${randomUUID()}` } });
    }
    if (url.includes("/auth/v3/")) return response({ code: 0, tenant_access_token: "synthetic-token" });
    if (url.endsWith("/cardkit/v1/cards")) return response({ code: 0, data: { card_id: `test-card-${randomUUID()}` } });
    if (url.includes("/cardkit/v1/cards/")) {
      if (failUpdate) { failUpdate = false; return response({ code: 500, msg: "temporary" }); }
      return response({ code: 0 });
    }
    if (url.includes("/im/v1/messages")) {
      if (unavailable && url.includes("union_id")) return response({ code: 230013, msg: "Bot has NO availability to this user" });
      if (failSend) { failSend = false; throw new Error("synthetic uncertain send"); }
      return response({ code: 0, data: { message_id: `message-${body.uuid}` } });
    }
    throw new Error("Unexpected external request in approval test");
  };
  for (const key of envKeys) delete process.env[key];
  process.env.FEISHU_APP_ID = "synthetic-project-app";
  process.env.FEISHU_APP_SECRET = "synthetic-secret";
  process.env.NOTIFICATION_DELIVERY_DISABLED = "false";
});
test.afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of envKeys) {
    const value = originalEnv[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

async function fixture(kind: ApprovalReference["kind"] = "MILESTONE", milestoneCount = 1) {
  const owner = await createAccountPerson("卡片提交人");
  const admin = await createAccountPerson("卡片审批人");
  await grantRole(admin.account.id, "PROJECT_ADMINISTRATOR");
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const termination = { ...terminationInput(8), plannedAt: at(milestoneCount + 9) };
  const draft = await createTaskDraft(actor(admin), { ...taskDraftInput({ ownerPersonId: owner.person.id, reviewerPersonId: admin.person.id }), plannedStartAt: at(-2),
    milestones: kind === "TERMINATION" ? [] : [{ ...milestoneInput("卡片验收", 2), expectedCompletedAt: at(2) }], termination });
  await activateTask(actor(owner), { taskId: draft.taskId, expectedLockVersion: draft.lockVersion });
  const plan = await currentPlan(draft.taskId);
  let approvalId: string;
  const revisionInput = { taskId: draft.taskId, basePlanVersionId: plan.id, baseTaskLockVersion: 1,
    reason: "调整计划", description: "调整时间和验收目标", replacementMilestones: Array.from({ length: milestoneCount }, (_, index) => ({ ...milestoneInput(milestoneCount === 1 ? "修订后目标" : `修订后目标 ${index + 1}`, 3), expectedCompletedAt: at(index + 3) })), termination, idempotencyKey: randomUUID() };
  if (kind === "MILESTONE") approvalId = (await submitMilestoneForReview(actor(owner), { milestoneNodeId: plan.nodes[0]!.nodeId, idempotencyKey: randomUUID(), evidences: [{ kind: "TEXT", note: "完整验收证据" }] })).reviewId;
  else if (kind === "TERMINATION") approvalId = (await submitTerminationForReview(actor(owner), { terminationNodeId: plan.nodes.at(-1)!.nodeId, outcome: "SUCCESS", summary: "结束总结", idempotencyKey: randomUUID() })).reviewId;
  else approvalId = (await createRevision(actor(owner), revisionInput)).revisionNodeId;
  const row = await prisma.notificationOutbox.findFirstOrThrow({ where: { channel: "project-management", payload: { contains: approvalId }, type: { in: ["milestone_review_submitted", "revision_pending_review", "termination_review_submitted"] } }, orderBy: { createdAt: "desc" } });
  process.env.FEISHU_DIRECT_MESSAGE_ALLOWED_OPEN_IDS = admin.openId;
  await projectManagementNotificationChannel.sendToRecipient(row, admin.openId);
  const card = await prisma.projectApprovalCard.findFirstOrThrow({ where: { outboxId: row.id, recipientAccountId: admin.account.id, sentAt: { not: null } } });
  return { owner, admin, draft, plan, approvalId, row, card, revisionInput };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
function pageClick(f: Fixture, page: number, viewVersion: number, comment = "", openId = f.admin.openId) {
  return handleFeishuCardAction({ operator: { open_id: openId }, action: {
    value: { domain: "project-management", version: 1, action: "timeline_page", cardRef: f.card.id, page, viewVersion },
    form_value: { approval_comment: comment },
  } }, { botKind: f.card.botKind === "approval" ? "approval" : "notification" });
}
function click(f: Fixture, decision = "APPROVED", comment = "", openId = f.admin.openId, unionId?: string) {
  return handleFeishuCardAction({ operator: { open_id: openId, union_id: unionId }, action: { value: { domain: "project-management", version: 1, cardRef: f.card.id, decision, requestKey: `${f.card.id}:${decision}` }, form_value: { approval_comment: comment } } }, { botKind: f.card.botKind === "approval" ? "approval" : "notification" });
}
async function syncCard(f: Fixture) {
  const jobs = await prisma.notificationOutbox.findMany({ where: { channel: "project-management-card-sync", payload: { contains: f.card.id } }, orderBy: { createdAt: "asc" } });
  for (const job of jobs) await projectApprovalCardSyncChannel.sendToRecipient(job, f.admin.openId);
}

test("revision timeline freezes full plans, shares images across recipients and keeps independent page drafts", async () => {
  const f = await fixture("REVISION", 12);
  const snapshot = f.card.snapshot as unknown as ApprovalSnapshot;
  expect(snapshot.timeline?.after.nodes).toHaveLength(14);
  expect(snapshot.timeline?.after.nodes.some((node) => node.kind === "REVISION")).toBe(true);
  expect(snapshot.timeline?.before.plannedStartAt).toBeTruthy();
  expect(requests.filter((request) => request.url.includes("/im/v1/images"))).toHaveLength(1);
  const second = await createAccountPerson("时间线另一审批人");
  await grantRole(second.account.id, "PROJECT_ADMINISTRATOR");
  process.env.FEISHU_DIRECT_MESSAGE_ALLOWED_OPEN_IDS = `${f.admin.openId},${second.openId}`;
  await projectManagementNotificationChannel.sendToRecipient(f.row, second.openId);
  expect(requests.filter((request) => request.url.includes("/im/v1/images"))).toHaveLength(1);
  const secondCard = await prisma.projectApprovalCard.findFirstOrThrow({ where: { outboxId: f.row.id, recipientAccountId: second.account.id } });
  const beforeRequests = requests.length;
  expect(await pageClick(f, 1, 0, "保留审批草稿")).toMatchObject({ toast: { type: "info" } });
  expect(requests).toHaveLength(beforeRequests);
  expect(await prisma.projectApprovalCommand.count({ where: { cardRef: f.card.id } })).toBe(0);
  expect(await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: f.card.id } })).toMatchObject({ timelinePage: 1, timelineViewVersion: 1, commentDraft: "保留审批草稿", snapshot: f.card.snapshot });
  expect(await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: secondCard.id } })).toMatchObject({ timelinePage: 0, timelineViewVersion: 0, commentDraft: "" });
  const count = await prisma.notificationOutbox.count({ where: { channel: "project-management-card-sync", payload: { contains: f.card.id } } });
  await pageClick(f, 1, 0, "重复回调");
  await pageClick(f, 0, 0, "迟到回调");
  expect(await prisma.notificationOutbox.count({ where: { channel: "project-management-card-sync", payload: { contains: f.card.id } } })).toBe(count);
  await syncCard(f);
  const remote = requests.filter((request) => request.url.includes("/cardkit/v1/cards/")).at(-1)!;
  expect(JSON.stringify(remote.body)).toContain("保留审批草稿");
  expect(await pageClick(f, 0, 1, "继续保留")).toMatchObject({ toast: { type: "info" } });
  expect(await pageClick(f, 999, 2)).toMatchObject({ toast: { type: "error" } });
  expect(await pageClick(f, 1, 2, "越权", second.openId)).toMatchObject({ toast: { type: "error" } });
  await prisma.systemRoleAssignment.updateMany({ where: { accountId: f.admin.account.id }, data: { revokedAt: new Date() } });
  expect(await pageClick(f, 1, 2)).toMatchObject({ toast: { type: "error" } });
});

test("timeline uploads are retryable, cached by application and never replace the frozen snapshot", async () => {
  failImage = true;
  const f = await fixture("REVISION");
  const snapshot = f.card.snapshot as unknown as ApprovalSnapshot;
  const asset = await prisma.projectApprovalTimelineAsset.findFirstOrThrow({ where: { appId: "synthetic-project-app", imageKey: "" }, orderBy: { createdAt: "desc" } });
  expect(asset).toMatchObject({ attempts: 1, lockedUntil: null, lastError: "时间线图片生成或上传失败" });
  await syncCard(f);
  const assetJob = await prisma.notificationOutbox.findUniqueOrThrow({ where: { eventKey: `pm:approval-timeline:${f.card.id}:0` } });
  await expect(projectApprovalTimelineChannel.sendToRecipient(assetJob, f.admin.openId)).rejects.toThrow("时间线图片暂未就绪");
  await prisma.projectApprovalTimelineAsset.update({ where: { id: asset.id }, data: { nextRunAt: new Date(0) } });
  const target = await prisma.revisionNode.findUniqueOrThrow({ where: { id: f.approvalId }, include: { targetPlanVersion: { include: { nodes: { include: { node: { include: { milestone: true } } } } } } } });
  const milestone = target.targetPlanVersion!.nodes.find((entry) => entry.node.milestone)!.node.milestone!;
  await prisma.milestoneNode.update({ where: { id: milestone.id }, data: { goal: "后续数据库变化不能改写已送审快照" } });
  await projectApprovalTimelineChannel.sendToRecipient(assetJob, f.admin.openId);
  await syncCard(f);
  const ready = await prisma.projectApprovalTimelineAsset.findUniqueOrThrow({ where: { id: asset.id } });
  expect(ready.imageKey).not.toBe("");
  expect(ready.attempts).toBe(2);
  expect((await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: f.card.id } })).snapshot).toEqual(f.card.snapshot);
  const before = requests.length;
  await prepareTimelineImage(snapshot.timeline, 0, "approval", f.admin.openId);
  expect(requests).toHaveLength(before);
  process.env.FEISHU_NOTIFICATION_APP_ID = "synthetic-separate-app";
  process.env.FEISHU_NOTIFICATION_APP_SECRET = "synthetic-separate-secret";
  expect(await cachedTimelineImage(prisma, snapshot.timeline, 0, "notification")).toBeUndefined();
  process.env.NOTIFICATION_DELIVERY_DISABLED = "true";
  await prepareTimelineImage(snapshot.timeline, 0, "notification", f.admin.openId);
  expect(requests).toHaveLength(before);
});

test("timeline image leases share concurrent work, recover expiry and honor recipient guards", async () => {
  const f = await fixture("REVISION", 12);
  const timeline = (f.card.snapshot as unknown as ApprovalSnapshot).timeline!;
  const mockedFetch = globalThis.fetch;
  let uploading = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/im/v1/images")) { uploading = true; await gate; }
    return mockedFetch(input, init);
  };
  const first = prepareTimelineImage(timeline, 1, "approval", f.admin.openId);
  try {
    await expect.poll(() => uploading).toBe(true);
    await prepareTimelineImage(timeline, 1, "approval", f.admin.openId);
  } finally { release(); await first; }
  expect(requests.filter((request) => request.url.includes("/im/v1/images"))).toHaveLength(2);
  const key = await cachedTimelineImage(prisma, timeline, 1, "approval");
  expect(key).toBeTruthy();
  const asset = await prisma.projectApprovalTimelineAsset.findFirstOrThrow({ where: { imageKey: key } });
  expect(asset.attempts).toBe(1);
  await prisma.projectApprovalTimelineAsset.update({ where: { id: asset.id }, data: {
    imageKey: "", attempts: 8, claimToken: randomUUID(), lockedUntil: new Date(0), nextRunAt: new Date(0),
  } });
  await prepareTimelineImage(timeline, 1, "approval", f.admin.openId);
  expect(await prisma.projectApprovalTimelineAsset.findUniqueOrThrow({ where: { id: asset.id } })).toMatchObject({ attempts: 9, claimToken: null, lockedUntil: null, imageKey: expect.any(String) });
  const before = requests.length;
  process.env.FEISHU_DIRECT_MESSAGE_ALLOWED_OPEN_IDS = f.owner.openId;
  await prepareTimelineImage(timeline, 2, "approval", f.admin.openId);
  expect(requests).toHaveLength(before);
  expect(await cachedTimelineImage(prisma, timeline, 2, "approval")).toBeUndefined();
});

test("a slow timeline upload cannot delay approval result delivery or overwrite the final decision", async () => {
  const f = await fixture("REVISION", 12);
  await pageClick(f, 1, 0, "翻页草稿");
  const cardAfterPage = await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: f.card.id } });
  const pageJob = await prisma.notificationOutbox.findUniqueOrThrow({ where: { eventKey: `pm:approval-timeline:${f.card.id}:${cardAfterPage.timelineViewVersion}` } });
  const mockedFetch = globalThis.fetch;
  let uploading = false;
  let release!: () => void;
  const uploadGate = new Promise<void>((resolve) => { release = resolve; });
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/im/v1/images")) { uploading = true; await uploadGate; }
    return mockedFetch(input, init);
  };
  expect(pageJob.channel).toBe("project-management-timeline");
  const pageDelivery = projectApprovalTimelineChannel.sendToRecipient(pageJob, f.admin.openId);
  try {
    await expect.poll(() => uploading).toBe(true);
    await click(f, "APPROVED", "最终审批意见");
    await drainProjectApprovalCommands();
    const closed = await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: f.card.id } });
    const resultJob = await prisma.notificationOutbox.findUniqueOrThrow({ where: { eventKey: `pm:approval-card:${f.card.id}:${closed.revision}` } });
    expect(JSON.parse(resultJob.payload)).not.toHaveProperty("prepareTimeline");
    await projectApprovalCardSyncChannel.sendToRecipient(resultJob, f.admin.openId);
    expect(JSON.stringify(requests.filter((request) => request.url.includes("/cardkit/v1/cards/")).at(-1)!.body)).toContain("最终审批意见");
  } finally { release(); await pageDelivery; }
  await syncCard(f);
  expect(await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: f.card.id } })).toMatchObject({ result: { status: "APPROVED", comment: "最终审批意见" } });
  expect(await prisma.domainAuditEvent.count({ where: { entityId: f.approvalId, action: "pm.revision.apply" } })).toBe(1);
  expect(await pageClick(f, 0, 1)).toMatchObject({ toast: { type: "info" } });
  expect(await prisma.projectApprovalCommand.count({ where: { cardRef: f.card.id } })).toBe(1);
});

for (const kind of ["MILESTONE", "REVISION", "TERMINATION"] as const) {
  for (const decision of kind === "REVISION" ? ["APPROVED", "REJECTED"] : ["APPROVED", "REJECTED", "REVISION_REQUIRED"]) {
    test(`${kind}: ${decision} commits one decision, FEISHU audit and closed cards`, async () => {
      const f = await fixture(kind);
      const response = await click(f, decision, "测试审批意见");
      expect(response).toMatchObject({ toast: { type: "info", content: expect.stringContaining("已受理") } });
      await click(f, decision, "测试审批意见");
      expect(await prisma.projectApprovalCommand.count({ where: { cardRef: f.card.id } })).toBe(1);
      await drainProjectApprovalCommands();
      const command = await prisma.projectApprovalCommand.findFirstOrThrow({ where: { cardRef: f.card.id } });
      expect(command.status, command.lastError).toBe("SUCCEEDED");
      const audits = await prisma.domainAuditEvent.findMany({ where: { requestId: command.id } });
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ source: "FEISHU", actorAccountId: f.admin.account.id });
      await syncCard(f);
      const updated = await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: f.card.id } });
      expect(await prisma.notificationOutbox.findUniqueOrThrow({ where: { eventKey: `pm:approval-card:${updated.id}:${updated.revision}` } })).toMatchObject({ priority: 20 });
      expect(updated.result).toMatchObject({ status: decision, reviewerName: "卡片审批人", comment: "测试审批意见" });
      expect(updated.sequence).toBeGreaterThan(1);
      const remote = requests.filter((request) => request.url.includes("/cardkit/v1/cards/")).at(-1)!;
      expect(JSON.stringify(remote.body)).not.toContain('\\"callback\\"');
      expect(await prisma.inAppNotification.count({ where: { entityId: f.approvalId, readAt: null, title: { in: ["里程碑待验收", "计划修订待审批", "任务结束待审批"] } } })).toBe(0);
      await drainProjectApprovalCommands();
      expect(await prisma.domainAuditEvent.count({ where: { requestId: command.id } })).toBe(1);
    });
  }
}

test("empty reason, forged recipient, malformed action and changed replay are rejected", async () => {
  const f = await fixture();
  expect(await click(f, "REJECTED", "  ")).toMatchObject({ toast: { type: "error" } });
  expect(await click(f, "APPROVED", "", f.owner.openId)).toMatchObject({ toast: { type: "error" } });
  expect(await handleFeishuCardAction({ operator: { open_id: f.admin.openId }, action: { value: { domain: "project-management", cardRef: f.card.id } } }, { botKind: "approval" })).toMatchObject({ toast: { type: "error" } });
  expect(await prisma.projectApprovalCommand.count({ where: { cardRef: f.card.id } })).toBe(0);
  await click(f, "APPROVED", "原意见");
  expect(await click(f, "APPROVED", "替换意见")).toMatchObject({ toast: { type: "error" } });
  await prisma.person.update({ where: { id: f.admin.person.id }, data: { status: "INACTIVE" } });
  await drainProjectApprovalCommands();
  expect(await prisma.milestoneReview.findUniqueOrThrow({ where: { id: f.approvalId } })).toMatchObject({ result: "PENDING" });
  expect(await prisma.projectApprovalCommand.findFirstOrThrow({ where: { cardRef: f.card.id } })).toMatchObject({ status: "REJECTED" });
});

test("web approval wins over an accepted callback and synchronizes all recipient cards", async () => {
  const f = await fixture();
  const second = await createAccountPerson("另一审批人");
  await grantRole(second.account.id, "PROJECT_ADMINISTRATOR");
  process.env.FEISHU_DIRECT_MESSAGE_ALLOWED_OPEN_IDS = `${f.admin.openId},${second.openId}`;
  const secondRow = { ...f.row, payload: f.row.payload.replace(f.admin.openId, second.openId) };
  await projectManagementNotificationChannel.sendToRecipient(secondRow, second.openId);
  await click(f, "APPROVED");
  await reviewMilestone(actor(second), { reviewId: f.approvalId, result: "REJECTED", comment: "网页先处理" });
  const closedCards = await prisma.projectApprovalCard.findMany({ where: { approvalId: f.approvalId } });
  for (const card of closedCards) {
    const sync = await prisma.notificationOutbox.findUniqueOrThrow({ where: { eventKey: `pm:approval-card:${card.id}:${card.revision}` } });
    expect(sync.priority).toBe(card.recipientAccountId === second.account.id ? 20 : 10);
  }
  await drainProjectApprovalCommands();
  expect(await prisma.projectApprovalCommand.findFirstOrThrow({ where: { cardRef: f.card.id } })).toMatchObject({ status: "REJECTED" });
  const cards = await prisma.projectApprovalCard.findMany({ where: { approvalId: f.approvalId } });
  expect(cards).toHaveLength(2);
  for (const card of cards) expect(card.result).toMatchObject({ status: "REJECTED", reviewerName: "另一审批人" });
  expect(await prisma.domainAuditEvent.count({ where: { entityId: f.approvalId, action: "pm.milestone.review" } })).toBe(1);
});

test("revision resubmission isolates old callbacks and requires the matching round on web decisions", async () => {
  const f = await fixture("REVISION");
  await click(f, "APPROVED");
  await rejectRevision(actor(f.admin), { revisionNodeId: f.approvalId, expectedReviewRound: 1, comment: "补充计划" });
  const revision = await prisma.revisionNode.findUniqueOrThrow({ where: { id: f.approvalId }, include: { targetPlanVersion: true } });
  await reviseRejectedRevision(actor(f.owner), { ...f.revisionInput, revisionNodeId: f.approvalId, expectedTargetPlanUpdatedAt: revision.targetPlanVersion!.updatedAt.toISOString() });
  await drainProjectApprovalCommands();
  await expect(approveRevision(actor(f.admin), { revisionNodeId: f.approvalId, expectedReviewRound: 1 })).rejects.toThrow("审批轮次已更新");
  expect(await prisma.revisionNode.findUniqueOrThrow({ where: { id: f.approvalId } })).toMatchObject({ status: "PENDING_APPROVAL", reviewRound: 2 });
  expect(await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: f.card.id } })).toMatchObject({ result: { status: "REJECTED" } });
  await approveRevision(actor(f.admin), { revisionNodeId: f.approvalId, expectedReviewRound: 2 });
});

test("expired command leases recover and card update failure does not repeat business writes", async () => {
  const f = await fixture();
  await click(f, "APPROVED");
  await prisma.projectApprovalCommand.updateMany({ where: { cardRef: f.card.id }, data: { status: "PROCESSING", claimToken: randomUUID(), lockedUntil: new Date(0) } });
  await Promise.all([drainProjectApprovalCommands(), drainProjectApprovalCommands()]);
  failUpdate = true;
  await expect(syncCard(f)).rejects.toThrow("更新飞书卡片失败");
  expect(await prisma.milestoneReview.findUniqueOrThrow({ where: { id: f.approvalId } })).toMatchObject({ result: "APPROVED" });
  await syncCard(f);
  expect(await prisma.domainAuditEvent.count({ where: { entityId: f.approvalId, action: "pm.milestone.review" } })).toBe(1);
});

test("web decisions commit while a card refresh is in flight and its final result is retained", async () => {
  const f = await fixture();
  const mockedFetch = globalThis.fetch;
  let decidedDuringUpdate = false;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes("/cardkit/v1/cards/") && !decidedDuringUpdate) {
      decidedDuringUpdate = true;
      await reviewMilestone(actor(f.admin), { reviewId: f.approvalId, result: "APPROVED", comment: "网页与卡片刷新并发" });
    }
    return mockedFetch(input, init);
  };
  await syncCard(f);
  expect(decidedDuringUpdate).toBe(true);
  expect(await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: f.card.id } })).toMatchObject({ result: { status: "APPROVED", comment: "网页与卡片刷新并发" } });
  await syncCard(f);
  const remote = requests.filter((request) => request.url.includes("/cardkit/v1/cards/")).at(-1)!;
  expect(JSON.stringify(remote.body)).not.toContain('\\"callback\\"');
  expect(await prisma.domainAuditEvent.count({ where: { entityId: f.approvalId, action: "pm.milestone.review" } })).toBe(1);
});

test("late command failure rolls back approval, audit and notifications before a successful retry", async () => {
  const f = await fixture();
  await click(f, "APPROVED");
  const command = await prisma.projectApprovalCommand.findFirstOrThrow({ where: { cardRef: f.card.id } });
  const outboxBefore = await prisma.notificationOutbox.count({ where: { payload: { contains: f.approvalId } } });
  const notificationsBefore = await prisma.inAppNotification.count({ where: { entityId: f.approvalId } });
  // A command-specific trigger fails after the domain writes, inside the isolated runner database.
  const triggerName = `test_approval_failure_${randomUUID().replaceAll("-", "")}`;
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${triggerName}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."id" = '${command.id}' AND NEW."status" = 'SUCCEEDED' THEN RAISE EXCEPTION 'synthetic late failure'; END IF; RETURN NEW; END $$`);
  try {
    await prisma.$executeRawUnsafe(`CREATE TRIGGER "${triggerName}" BEFORE UPDATE ON "ProjectApprovalCommand" FOR EACH ROW EXECUTE FUNCTION "${triggerName}"()`);
    await drainProjectApprovalCommands();
    expect(await prisma.projectApprovalCommand.findUniqueOrThrow({ where: { id: command.id } })).toMatchObject({ status: "FAILED", attempts: 1 });
    expect(await prisma.milestoneReview.findUniqueOrThrow({ where: { id: f.approvalId } })).toMatchObject({ result: "PENDING", reviewedAt: null });
    expect(await prisma.domainAuditEvent.count({ where: { requestId: command.id } })).toBe(0);
    expect(await prisma.notificationOutbox.count({ where: { payload: { contains: f.approvalId } } })).toBe(outboxBefore);
    expect(await prisma.inAppNotification.count({ where: { entityId: f.approvalId } })).toBe(notificationsBefore);
    expect(await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: f.row.id } })).toMatchObject({ status: "PENDING" });
    expect(await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: f.card.id } })).toMatchObject({ result: null });
  } finally {
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${triggerName}" ON "ProjectApprovalCommand"`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION "${triggerName}"()`);
  }
  await prisma.projectApprovalCommand.update({ where: { id: command.id }, data: { nextRunAt: new Date(0) } });
  await drainProjectApprovalCommands();
  expect(await prisma.projectApprovalCommand.findUniqueOrThrow({ where: { id: command.id } })).toMatchObject({ status: "SUCCEEDED", attempts: 2 });
  expect(await prisma.milestoneReview.findUniqueOrThrow({ where: { id: f.approvalId } })).toMatchObject({ result: "APPROVED" });
  expect(await prisma.domainAuditEvent.count({ where: { requestId: command.id } })).toBe(1);
});

test("revoked global roles and mismatched bots cannot approve; cancellation closes queued cards", async () => {
  const f = await fixture("REVISION");
  process.env.FEISHU_NOTIFICATION_APP_ID = "synthetic-other-bot";
  process.env.FEISHU_NOTIFICATION_APP_SECRET = "synthetic-other-secret";
  process.env.FEISHU_APPROVAL_APP_ID = "synthetic-project-app";
  process.env.FEISHU_APPROVAL_APP_SECRET = "synthetic-secret";
  expect(await handleFeishuCardAction({ operator: { open_id: f.admin.openId }, action: { value: { domain: "project-management", version: 1, cardRef: f.card.id, decision: "APPROVED", requestKey: `${f.card.id}:APPROVED` } } }, { botKind: "notification" })).toMatchObject({ toast: { type: "error" } });
  await click(f, "APPROVED");
  await prisma.systemRoleAssignment.updateMany({ where: { accountId: f.admin.account.id }, data: { revokedAt: new Date() } });
  await drainProjectApprovalCommands();
  expect(await prisma.projectApprovalCommand.findFirstOrThrow({ where: { cardRef: f.card.id } })).toMatchObject({ status: "REJECTED" });
  expect(await prisma.revisionNode.findUniqueOrThrow({ where: { id: f.approvalId } })).toMatchObject({ status: "PENDING_APPROVAL" });
  expect(await click(f, "REJECTED", "无权处理")).toMatchObject({ toast: { type: "error" } });
  await cancelRevision(actor(f.owner), { revisionNodeId: f.approvalId, comment: "取消申请" });
  expect(await prisma.projectApprovalCard.findUniqueOrThrow({ where: { id: f.card.id } })).toMatchObject({ result: { status: "CANCELLED" } });
  expect(await prisma.notificationOutbox.findUniqueOrThrow({ where: { id: f.row.id } })).toMatchObject({ status: "CANCELED" });
});

test("either worker can accept a callback when both bot roles share the same application", async () => {
  const f = await fixture();
  expect(await handleFeishuCardAction({ operator: { open_id: f.admin.openId }, action: { value: { domain: "project-management", version: 1, cardRef: f.card.id, decision: "APPROVED", requestKey: `${f.card.id}:APPROVED` } } }, { botKind: "notification" })).toMatchObject({ toast: { type: "info" } });
  await drainProjectApprovalCommands();
  expect(await prisma.milestoneReview.findUniqueOrThrow({ where: { id: f.approvalId } })).toMatchObject({ result: "APPROVED" });
});

test("cross-application callbacks use union identity without rewriting the login identity", async () => {
  const f = await fixture();
  const unionId = `on_test_${randomUUID()}`;
  await prisma.accountIdentity.updateMany({ where: { accountId: f.admin.account.id }, data: { unionId } });
  process.env.FEISHU_APPROVAL_APP_ID = "synthetic-independent-app";
  process.env.FEISHU_APPROVAL_APP_SECRET = "synthetic-independent-secret";
  expect(await click(f, "APPROVED", "", "ou_different_application")).toMatchObject({ toast: { type: "error" } });
  expect(await click(f, "APPROVED", "", "ou_different_application", unionId)).toMatchObject({ toast: { type: "info" } });
  await drainProjectApprovalCommands();
  expect(await prisma.accountIdentity.findFirstOrThrow({ where: { accountId: f.admin.account.id } })).toMatchObject({ openId: f.admin.openId });
});

test("delivery guards cover both creation and updates; uncertain sends reuse the card and UUID", async () => {
  const f = await fixture();
  const second = await createAccountPerson("重试收件人");
  await grantRole(second.account.id, "PROJECT_ADMINISTRATOR");
  process.env.FEISHU_DIRECT_MESSAGE_ALLOWED_OPEN_IDS = `${f.admin.openId},${second.openId}`;
  const count = requests.length;
  process.env.NOTIFICATION_DELIVERY_DISABLED = "true";
  await expect(projectManagementNotificationChannel.sendToRecipient(f.row, second.openId)).rejects.toThrow("SKIPPED");
  await expect(syncCard(f)).rejects.toThrow("投递保护");
  expect(requests).toHaveLength(count);
  process.env.NOTIFICATION_DELIVERY_DISABLED = "false";
  failSend = true;
  await expect(projectManagementNotificationChannel.sendToRecipient(f.row, second.openId)).rejects.toThrow("uncertain send");
  await projectManagementNotificationChannel.sendToRecipient(f.row, second.openId);
  const messages = requests.filter((request) => request.url.includes("/im/v1/messages") && request.body.receive_id === second.openId);
  expect(messages).toHaveLength(2);
  expect(messages[0]!.body.uuid).toBe(messages[1]!.body.uuid);
  expect(messages[0]!.body.content).toBe(messages[1]!.body.content);
  const card = await prisma.projectApprovalCard.findFirstOrThrow({ where: { outboxId: f.row.id, recipientAccountId: second.account.id } });
  expect(card.sentAt).not.toBeNull();
});

test("approval bot fallback records the actual application for later callbacks and updates", async () => {
  const f = await fixture();
  const second = await createAccountPerson("回退收件人");
  await grantRole(second.account.id, "PROJECT_ADMINISTRATOR");
  const unionId = `on_fallback_${randomUUID()}`;
  await prisma.accountIdentity.updateMany({ where: { accountId: second.account.id }, data: { unionId } });
  await prisma.user.create({ data: { accountId: second.account.id, openId: second.openId, unionId, name: "回退收件人" } });
  process.env.FEISHU_DIRECT_MESSAGE_ALLOWED_OPEN_IDS = second.openId;
  process.env.FEISHU_APPROVAL_APP_ID = "synthetic-independent-app";
  process.env.FEISHU_APPROVAL_APP_SECRET = "synthetic-independent-secret";
  unavailable = true;
  await projectManagementNotificationChannel.sendToRecipient(f.row, second.openId);
  const card = await prisma.projectApprovalCard.findFirstOrThrow({ where: { outboxId: f.row.id, recipientAccountId: second.account.id, sentAt: { not: null } } });
  expect(card.botKind).toBe("notification");
  const adapted = { ...f, admin: second, card };
  expect(await click(adapted, "APPROVED", "", second.openId, unionId)).toMatchObject({ toast: { type: "info" } });
  await drainProjectApprovalCommands();
  await syncCard(adapted);
});

test("legacy payloads keep their link card and never create an interactive binding", async () => {
  const f = await fixture();
  const decoded = JSON.parse(f.row.payload) as { approval?: { reference: ApprovalReference; snapshot: ApprovalSnapshot } };
  delete decoded.approval;
  const legacy = { ...f.row, id: randomUUID(), payload: JSON.stringify(decoded) };
  await projectManagementNotificationChannel.sendToRecipient(legacy, f.admin.openId);
  expect(await prisma.projectApprovalCard.count({ where: { outboxId: legacy.id } })).toBe(0);
  const message = requests.filter((request) => request.url.includes("/im/v1/messages")).at(-1)!;
  expect(String(message.body.content)).toContain("查看并审批");
});
