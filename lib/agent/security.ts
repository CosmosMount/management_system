import { createHmac, timingSafeEqual } from "node:crypto";
import { AGENT_PROOF_MAX_LENGTH, AGENT_REPLY_TARGET_MAX_LENGTH, AgentError, eventSchema, type AgentEvent } from "./contracts";

export function sameSecret(left: string, right: string): boolean {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function signAgentEvent(event: AgentEvent, key: string): string {
  const payload = Buffer.from(JSON.stringify(eventSchema.parse(event))).toString("base64url");
  return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
}

export function verifyAgentEvent(proof: string, key: string, appId: string, tenantKey: string, now = Date.now()): AgentEvent {
  const [payload, signature, extra] = proof.split(".");
  if (!payload || !signature || extra || proof.length > AGENT_PROOF_MAX_LENGTH || !sameSecret(signature, createHmac("sha256", key).update(payload).digest("base64url"))) {
    throw new AgentError("DENIED", "无法验证对话身份");
  }
  let event: AgentEvent;
  try { event = eventSchema.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))); }
  catch { throw new AgentError("INVALID", "对话消息格式无效"); }
  if (event.appId !== appId || event.tenantKey !== tenantKey || event.receivedAt > now + 30_000 || event.receivedAt < now - 5 * 60_000) {
    throw new AgentError("DENIED", "对话身份已过期，请重新发送消息");
  }
  return event;
}

export function signAgentReplyTarget(event: AgentEvent, accountId: string, messageId: string, key: string): string {
  if (!/^om_[A-Za-z0-9_-]{1,197}$/.test(messageId)) throw new AgentError("UNAVAILABLE", "未取得有效的回复消息标识");
  const binding = JSON.stringify([event.appId, event.tenantKey, event.messageId, event.chatId, event.openId, event.unionId ?? "", accountId, messageId]);
  // Domain separation prevents an ingress proof from being reused as an update target.
  const signature = createHmac("sha256", key).update("agent.reply-target.v1\0").update(binding).digest("base64url");
  return `${messageId}.${signature}`;
}

export function verifyAgentReplyTarget(target: string, event: AgentEvent, accountId: string, key: string): string {
  const [messageId, signature, extra] = target.split(".");
  if (target.length > AGENT_REPLY_TARGET_MAX_LENGTH || !messageId || !signature || extra || !/^om_[A-Za-z0-9_-]{1,197}$/.test(messageId) || !sameSecret(target, signAgentReplyTarget(event, accountId, messageId, key))) {
    throw new AgentError("DENIED", "无法验证需要更新的回复消息");
  }
  return messageId;
}
