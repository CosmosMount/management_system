import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { ProjectManagementActor } from "@/lib/project-management/identity";
import { authorize, projectReadableWhere, taskReadableWhere } from "@/lib/project-management/authorization";
import { taskStatusLabels, taskNodeStatusLabels, taskNodeTypeLabels } from "@/lib/project-management/labels";
import { getActionInbox } from "@/lib/project-management/queries/action-inbox-queries";
import { canViewProcurementOrder, procurementListWhere } from "@/lib/procurement-visibility";
import { canHandleProcurementOrder, procurementPendingOrderHref } from "@/lib/procurement-pending-orders";
import { statusLabels, type UserRoleRecord } from "@/lib/permissions-client";
import { sendFeishuDirectMessage } from "@/lib/feishu-message";
import { AgentError, gatewayRequestSchema, mergeSources, type AgentActor, type AgentEvent, type AgentRead, type AgentSource } from "./contracts";
import { signAgentReplyTarget, verifyAgentEvent, verifyAgentReplyTarget } from "./security";
import { agentEnabled } from "./config";
import { AGENT_RECEIPT_TEXT, buildAgentReplyCard } from "./reply-card";
import { updateAgentReply } from "./reply-update";

export type GatewayConfig = { ingressSecret: string; appId: string; oauthAppId: string; tenantKey: string; appOrigin: string };
type ActorContext = { actor: AgentActor; pm: ProjectManagementActor; roles: UserRoleRecord[]; canonicalOpenId: string; recipient: string; superAdmin: boolean };

export async function resolveAgentActor(event: AgentEvent, config: GatewayConfig): Promise<ActorContext> {
  const sameApp = event.appId === config.oauthAppId;
  if (!sameApp && !event.unionId) throw new AgentError("DENIED", "请先登录系统完成身份绑定");
  const identities = await prisma.accountIdentity.findMany({
    where: { provider: "FEISHU", tenantId: "default", OR: [...(event.unionId ? [{ unionId: event.unionId }] : []), ...(sameApp ? [{ openId: event.openId }] : [])] },
    select: { openId: true, unionId: true, account: { select: { id: true, person: { select: { id: true, displayName: true, status: true } }, reimbursementUser: { select: { openId: true } }, systemRoles: { where: { revokedAt: null }, select: { role: true, team: true, techGroup: true } }, reimbursementRoles: { where: { revokedAt: null, role: { not: "SUPER_ADMIN" } }, select: { role: true, team: true, techGroup: true } } } } },
    take: 2,
  });
  const identity = identities[0]; const account = identity?.account;
  if (identities.length !== 1 || !account?.person || account.person.status !== "ACTIVE" || !identity.openId || !account.reimbursementUser || account.reimbursementUser.openId !== identity.openId || (event.unionId && identity.unionId !== event.unionId) || (sameApp && identity.openId !== event.openId)) {
    throw new AgentError("DENIED", "当前账号未完成身份绑定或已停用，请联系管理员");
  }
  const superAdmin = account.systemRoles.some((role) => role.role === "SUPER_ADMINISTRATOR" && !role.team && !role.techGroup);
  const roles: UserRoleRecord[] = [...account.reimbursementRoles, ...(superAdmin ? [{ role: "SUPER_ADMIN" as const, team: "", techGroup: "" }] : [])];
  const fingerprint = createHash("sha256").update(JSON.stringify({ id: account.id, personId: account.person.id, openId: identity.openId, unionId: identity.unionId, roles: roles.map((role) => JSON.stringify(role)).sort(), projectRoles: account.systemRoles.map((role) => JSON.stringify(role)).sort() })).digest("hex");
  return {
    actor: { accountId: account.id, name: account.person.displayName, fingerprint },
    pm: { accountId: account.id, personId: account.person.id, openId: identity.openId, unionId: identity.unionId, isActive: true, systemRoles: account.systemRoles },
    roles, canonicalOpenId: identity.openId, recipient: event.unionId ?? event.openId, superAdmin,
  };
}

async function assertSources(context: ActorContext, sources: AgentSource[]) {
  const groups = { project: sources.filter((s) => s.kind === "project").map((s) => s.id), task: sources.filter((s) => s.kind === "task").map((s) => s.id), order: sources.filter((s) => s.kind === "order").map((s) => s.id) };
  const [projects, tasks, orders] = await Promise.all([
    prisma.project.count({ where: { AND: [projectReadableWhere(context.pm), { id: { in: groups.project } }] } }),
    prisma.task.count({ where: { AND: [taskReadableWhere(context.pm), { id: { in: groups.task } }] } }),
    prisma.purchaseOrder.findMany({ where: { id: { in: groups.order } }, select: { id: true, status: true, initiator: { select: { openId: true } } } }),
  ]);
  if (projects !== groups.project.length || tasks !== groups.task.length || orders.length !== groups.order.length || orders.some((order) => !canViewProcurementOrder(order.status, context.canonicalOpenId, order.initiator.openId, context.superAdmin))) {
    throw new AgentError("DENIED", "相关内容已不可访问，请重新查询");
  }
}

const orderSelect = {
  id: true, orderNo: true, initiatorName: true, team: true, techGroup: true, totalPrice: true, status: true,
  purchaseApprovedAt: true, reimbursementStartedAt: true, reimbursementClosedAt: true, updatedAt: true,
  teamApproved: true, techGroupApproved: true, purchaseApprovalRound: true,
  initiator: { select: { openId: true } }, purchaseApprovals: { select: { approverId: true, round: true, approvedAt: true } },
} as const;

async function readBusiness(context: ActorContext, input: AgentRead, origin: string): Promise<{ data: unknown; sources: AgentSource[] }> {
  const link = (path: string) => new URL(path, origin).toString();
  const sources: AgentSource[] = [];
  const add = (kind: AgentSource["kind"], id: string) => { sources.push({ kind, id }); };
  const query = input.query ?? "";
  if (input.resource === "projects" || input.resource === "project") {
    const rows = await prisma.project.findMany({ where: { AND: [projectReadableWhere(context.pm), input.id ? { id: input.id } : {}, query ? { name: { contains: query, mode: "insensitive" } } : {}] }, select: { id: true, name: true, description: true, status: true, updatedAt: true }, skip: input.offset, take: input.limit + 1, orderBy: [{ updatedAt: "desc" }, { id: "asc" }] });
    if (input.resource === "project" && !rows.length) throw new AgentError("DENIED", "项目不存在或不可访问");
    const labels = { DRAFT: "草稿", PENDING_APPROVAL: "待立项审批", ACTIVE: "进行中", COMPLETED: "已完成" };
    const items = rows.slice(0, input.limit).map((row) => { add("project", row.id); return { ...row, status: labels[row.status], description: row.description.slice(0, 2000), href: link(`/progress/projects/${row.id}`) }; });
    return { data: { items, nextOffset: rows.length > input.limit ? input.offset + input.limit : null }, sources };
  }
  if (input.resource === "tasks" || input.resource === "task") {
    const detail = input.resource === "task";
    const rows = await prisma.task.findMany({
      where: { AND: [taskReadableWhere(context.pm), input.id ? { id: input.id } : {}, query ? { title: { contains: query, mode: "insensitive" } } : {}] },
      select: {
        id: true, title: true, description: true, status: true, team: true, techGroup: true, createdByAccountId: true, updatedAt: true,
        members: { where: { removedAt: null }, select: { personId: true, role: true } },
        currentPlanVersion: { select: { nodes: {
          where: { node: { deletedAt: null } }, orderBy: { sequence: "asc" }, take: detail ? 51 : 0,
          select: { node: { select: {
            type: true, status: true,
            milestone: { select: { goal: true, expectedCompletedAt: true, completedAt: true } },
            termination: { select: { name: true, plannedAt: true } },
          } } },
        } } },
      },
      skip: input.offset, take: input.limit + 1, orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    });
    if (input.resource === "task" && !rows.length) throw new AgentError("DENIED", "任务不存在或不可访问");
    const items = rows.slice(0, input.limit).map((row) => {
      add("task", row.id);
      const actions = ([ ["task.update_metadata", "编辑任务"], ["revision.create", "修订计划"], ["milestone.submit_review", "提交验收"] ] as const).filter(([action]) => authorize({ actor: context.pm, action, resource: { type: "task", ...row } }).allowed).map(([, label]) => label);
      return { id: row.id, title: row.title, description: row.description.slice(0, 2000), status: taskStatusLabels[row.status], updatedAt: row.updatedAt, ...(detail ? { milestones: row.currentPlanVersion.nodes.slice(0, 50).map(({ node }) => ({ ...node, type: taskNodeTypeLabels[node.type], status: taskNodeStatusLabels[node.status] })), milestonesTruncated: row.currentPlanVersion.nodes.length > 50 } : {}), availableInSystem: ["DRAFT", "ACTIVE"].includes(row.status) ? actions : [], actionNote: "角色允许的操作入口，具体状态和审批门禁仍以系统页面为准", href: link(`/progress/tasks/${row.id}`) };
    });
    return { data: { items, nextOffset: rows.length > input.limit ? input.offset + input.limit : null }, sources };
  }
  if (input.resource === "project_inbox") {
    const page = await getActionInbox({ actor: context.pm, input: { limit: input.limit, cursor: input.cursor } });
    for (const item of page.items) { if (item.taskId) add("task", item.taskId); if (item.projectId) add("project", item.projectId); }
    return { data: { items: page.items.map((item) => ({ title: item.title, summary: item.summary, action: item.actionLabel, href: link(item.href), relevantAt: item.relevantAt })), totalCount: page.totalCount, nextCursor: page.nextCursor }, sources: mergeSources(sources) };
  }
  const pending = input.resource === "procurement_inbox";
  const detail = input.resource === "order";
  const scanLimit = pending ? 200 : input.limit;
  const rows = await prisma.purchaseOrder.findMany({ where: { AND: [detail ? {} : procurementListWhere(context.canonicalOpenId, { includeRejected: true }), input.id ? { id: input.id } : {}, query ? { orderNo: { contains: query, mode: "insensitive" } } : {}, pending ? { status: { in: ["MANAGEMENT_REVIEW", "TEACHER_REVIEW", "PURCHASE_APPROVED", "PENDING_APPLICANT_DOCS", "PENDING_FINANCE_REVIEW", "PENDING_APPLICANT_CONFIRM"] } } : {}] }, select: { ...orderSelect, ...(detail ? { items: { take: 51, orderBy: { id: "asc" as const }, select: { name: true, spec: true, quantity: true, unitPrice: true } } } : {}) }, skip: input.offset, take: scanLimit + 1, orderBy: [{ updatedAt: "desc" }, { id: "asc" }] });
  const visible = rows.slice(0, scanLimit).filter((row) => canViewProcurementOrder(row.status, context.canonicalOpenId, row.initiator.openId, context.superAdmin));
  if (detail && !visible.length) throw new AgentError("DENIED", "订单不存在或不可访问");
  let consumed = 0;
  const items = [];
  for (const row of visible) {
    consumed += 1;
    const canHandle = canHandleProcurementOrder({ ...row, initiatorOpenId: row.initiator.openId, managementCanApprove: row.status === "MANAGEMENT_REVIEW" && row.purchaseApprovals.some((approval) => approval.round === row.purchaseApprovalRound && approval.approverId === context.actor.accountId && !approval.approvedAt) }, context.canonicalOpenId, context.roles);
    if (pending && !canHandle) continue;
    add("order", row.id);
    items.push({ id: row.id, orderNo: row.orderNo, initiatorName: row.initiatorName, team: row.team, techGroup: row.techGroup, totalPrice: row.totalPrice, status: statusLabels[row.status], purchaseApprovedAt: row.purchaseApprovedAt, reimbursementStartedAt: row.reimbursementStartedAt, reimbursementClosedAt: row.reimbursementClosedAt, updatedAt: row.updatedAt, canHandleInSystem: canHandle, href: link(procurementPendingOrderHref(row.id, row.status)), ...(detail ? { items: row.items?.slice(0, 50), itemsTruncated: (row.items?.length ?? 0) > 50 } : {}) });
    if (items.length >= input.limit) break;
  }
  return { data: { items, nextOffset: rows.length > consumed ? input.offset + consumed : null, ...(pending ? { note: "按批次扫描本人待办；有 nextOffset 时继续读取，不代表完整统计" } : {}) }, sources };
}

export async function handleAgentGateway(body: unknown, config: GatewayConfig): Promise<unknown> {
  const request = gatewayRequestSchema.parse(body);
  const event = verifyAgentEvent(request.proof, config.ingressSecret, config.appId, config.tenantKey);
  const context = await resolveAgentActor(event, config);
  if (request.action === "authorize") return { actor: context.actor, event };
  if (request.action === "read") {
    const result = await readBusiness(context, request.input, config.appOrigin);
    const refreshed = await resolveAgentActor(event, config);
    if (refreshed.actor.fingerprint !== context.actor.fingerprint) throw new AgentError("DENIED", "权限已变化，请重新查询");
    await assertSources(refreshed, result.sources);
    return { ...result, actor: refreshed.actor, queriedAt: new Date().toISOString() };
  }
  if (context.actor.fingerprint !== request.fingerprint) throw new AgentError("DENIED", "权限已变化，请重新查询");
  await assertSources(context, mergeSources(request.sources));
  if (request.action === "validate") return { valid: true };
  if (!agentEnabled()) return { status: "skipped", reason: "agent_disabled" };
  const eventKey = `agent:${event.appId}:${event.messageId}${request.kind === "RECEIPT" ? ":receipt" : ""}`;
  if (request.kind === "FINAL") {
    if (!request.target) throw new AgentError("DENIED", "找不到可更新的回复消息，请重新发送");
    const messageId = verifyAgentReplyTarget(request.target, event, context.actor.accountId, config.ingressSecret);
    return updateAgentReply(context.recipient, messageId, buildAgentReplyCard(context.actor.name, request.text, "FINAL"), eventKey);
  }
  if (request.target) throw new AgentError("INVALID", "接收提示不能指定已有消息");
  const result = await sendFeishuDirectMessage({ recipientOpenId: context.recipient, botKind: "notification", purpose: "notification", idempotencyKey: createHash("sha256").update(eventKey).digest("hex").slice(0, 32), message: { type: "interactive", card: buildAgentReplyCard(context.actor.name, AGENT_RECEIPT_TEXT, "RECEIPT") }, logContext: { action: "agent.receipt", channel: "agent", eventKey } });
  if (result.status === "skipped") return result;
  if (!result.messageId) throw new AgentError("UNAVAILABLE", "未取得回复消息标识，请重新发送");
  return { status: "sent", target: signAgentReplyTarget(event, context.actor.accountId, result.messageId, config.ingressSecret) };
}
