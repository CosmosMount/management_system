import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";
import { agentEnabled, agentEndpoint, agentSecret, requiredAgentEnv } from "./config";
import { signAgentEvent } from "./security";
import { postAgentJson } from "./http";
import { logger } from "@/lib/logger";

const incomingSchema = z.object({
  sender: z.object({ sender_type: z.literal("user"), tenant_key: z.string(), sender_id: z.object({ open_id: z.string(), union_id: z.string().optional() }) }),
  message: z.object({ message_id: z.string(), chat_id: z.string(), chat_type: z.literal("p2p"), message_type: z.literal("text"), content: z.string().max(40000), create_time: z.string() }),
});
let blockedUntil = 0;
let pending = 0;

export async function forwardAgentMessage(data: unknown, appId: string): Promise<void> {
  if (!agentEnabled() || Date.now() < blockedUntil || pending >= 2) return;
  try {
    const parsed = incomingSchema.safeParse(data);
    if (!parsed.success) return;
    const { sender, message } = parsed.data;
    const createdAt = Number(message.create_time);
    if (!Number.isFinite(createdAt) || Math.abs(Date.now() - createdAt) > 300_000 || sender.tenant_key !== requiredAgentEnv("AGENT_FEISHU_TENANT_KEY")) return;
    const content = z.object({ text: z.string().trim().min(1).max(8000) }).parse(JSON.parse(message.content));
    const proof = signAgentEvent({ appId, tenantKey: sender.tenant_key, messageId: message.message_id, chatId: message.chat_id, openId: sender.sender_id.open_id, unionId: sender.sender_id.union_id?.trim() || undefined, text: content.text, receivedAt: createdAt }, agentSecret("AGENT_INGRESS_SECRET"));
    const url = new URL("/internal/agent/v1/events", agentEndpoint("AGENT_SERVICE_URL"));
    const serviceSecret = agentSecret("AGENT_SERVICE_SECRET");
    pending += 1;
    const forwarding = postAgentJson(url, serviceSecret, { proof }, AbortSignal.timeout(5000))
      .catch(() => {
        blockedUntil = Date.now() + 10_000;
        logger.warn("agent.ingress.unavailable", { module: "agent", result: "skipped" });
      }).finally(() => { pending -= 1; });
    // Keep the original card callback budget without aborting a healthy identity lookup.
    await Promise.race([forwarding, delay(300)]);
  } catch {
    blockedUntil = Date.now() + 10_000;
    logger.warn("agent.ingress.unavailable", { module: "agent", result: "skipped" });
  }
}
