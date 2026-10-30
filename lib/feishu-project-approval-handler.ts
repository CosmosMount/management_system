import { prisma } from "@/lib/prisma";
import { cardToast } from "@/lib/feishu-card-response";
import { getFeishuCredentialsByBotKind, getOAuthFeishuCredentials, type FeishuBotKind } from "@/lib/feishu-app-config";
import { acceptProjectApprovalCommand, approvalActorForAccount } from "@/lib/project-management/approvals/commands";
import { approvalActionSchema, decodeCardValue } from "@/lib/project-management/approvals/contract";
import { toProjectManagementServiceError } from "@/lib/project-management/application/errors";
import { timelinePageActionSchema } from "@/lib/project-management/approvals/timeline-contract";
import { acceptTimelinePage } from "@/lib/project-management/approvals/timeline-navigation";

export type FeishuProjectApprovalPayload = {
  operator?: { open_id?: string; union_id?: string };
  action?: { value?: unknown; form_value?: unknown };
};

export async function handleProjectApprovalCardAction(data: FeishuProjectApprovalPayload, botKind: FeishuBotKind) {
  try {
    const openId = data.operator?.open_id?.trim();
    const unionId = data.operator?.union_id?.trim();
    if (!openId) return cardToast("error", "无法识别操作人");
    const sameApp = getFeishuCredentialsByBotKind(botKind).appId === getOAuthFeishuCredentials().appId;
    if (!sameApp && !unionId) return cardToast("error", "无法关联飞书审批身份，请在系统中审批并联系管理员同步账号");
    const identities = await prisma.accountIdentity.findMany({ where: {
      provider: "FEISHU", tenantId: "default",
      OR: [...(unionId ? [{ unionId }] : []), ...(sameApp ? [{ openId }] : [])],
    }, select: { accountId: true, openId: true, unionId: true } });
    if (identities.length !== 1 || (sameApp && identities[0]!.openId !== openId) || (unionId && identities[0]!.unionId !== unionId)) {
      return cardToast("error", "飞书身份未绑定或存在冲突，请在系统中审批并联系管理员");
    }
    const actor = await approvalActorForAccount(prisma, identities[0]!.accountId);
    const value = decodeCardValue(data.action?.value);
    const pageAction = timelinePageActionSchema.safeParse(value);
    const action = pageAction.success ? pageAction.data : approvalActionSchema.parse(value);
    const card = await prisma.projectApprovalCard.findUnique({ where: { id: action.cardRef }, select: { botKind: true } });
    if (!card || (card.botKind !== "approval" && card.botKind !== "notification") || getFeishuCredentialsByBotKind(card.botKind).appId !== getFeishuCredentialsByBotKind(botKind).appId) {
      return cardToast("error", "该卡片不属于当前机器人应用");
    }
    const form = decodeCardValue(data.action?.form_value);
    const comment = form && typeof form === "object" && "approval_comment" in form ? form.approval_comment : "";
    if (pageAction.success) {
      const changed = await acceptTimelinePage(actor, pageAction.data, comment, card.botKind);
      return cardToast("info", changed ? "已受理，正在加载时间线" : "页面已更新，请查看最新卡片");
    }
    // Both worker roles may receive events from one shared Feishu application.
    const command = await acceptProjectApprovalCommand(actor, action, comment, card.botKind);
    if (command.status === "SUCCEEDED") return cardToast("info", "该操作已完成，请查看审批结果");
    if (command.status === "REJECTED") return cardToast("error", command.lastError);
    return cardToast("info", "已受理，正在处理，请稍候查看卡片结果");
  } catch (error) {
    const mapped = toProjectManagementServiceError(error);
    return cardToast("error", mapped.code === "INTERNAL_ERROR" ? "暂时无法受理，请稍后重试或在系统中审批" : mapped.message);
  }
}
