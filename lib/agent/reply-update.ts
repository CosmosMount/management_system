import { getFeishuTenantAccessTokenByBotKind } from "@/lib/feishu-auth";
import { isFeishuDirectMessageAllowed, isNotificationDeliveryDisabled, logFeishuDeliveryDisabled } from "@/lib/feishu-delivery-guard";
import { fetchFeishu } from "@/lib/feishu-http";
import { logger } from "@/lib/logger";
import { AgentError } from "./contracts";

// Called only after the gateway verifies the target's event/account binding and permissions.
export async function updateAgentReply(recipient: string, messageId: string, card: Record<string, unknown>, eventKey: string) {
  if (isNotificationDeliveryDisabled()) {
    logFeishuDeliveryDisabled({ action: "agent.reply.update", channel: "agent", botKind: "notification", target: "direct_message" });
    return { status: "skipped" as const, reason: "delivery_disabled" };
  }
  if (!(await isFeishuDirectMessageAllowed(recipient))) return { status: "skipped" as const, reason: "recipient_not_allowed" };
  const token = await getFeishuTenantAccessTokenByBotKind("notification");
  const response = await fetchFeishu(`https://open.feishu.cn/open-apis/im/v1/messages/${encodeURIComponent(messageId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json; charset=utf-8", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ content: JSON.stringify(card) }),
  });
  const result = await response.json() as { code?: number };
  if (!response.ok || result.code !== 0) throw new AgentError("UNAVAILABLE", "回复消息暂时无法更新");
  logger.info("agent.reply.updated", { module: "agent", eventKey, result: "success" });
  return { status: "sent" as const };
}
