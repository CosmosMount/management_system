"use server";

import { requireGlobalSuperAdministrator } from "@/lib/account-authorization";
import { agentEndpoint, agentSecret } from "@/lib/agent/config";
import { readLimitedJsonResponse } from "@/lib/agent/http";
import { adminCommandSchema, settingsViewSchema, type AgentAdminResult } from "@/lib/agent/settings-contracts";
import { z } from "zod";
import { logger } from "@/lib/logger";

const serviceErrorSchema = z.object({ code: z.enum(["DENIED", "INVALID", "UNAVAILABLE", "CONFLICT", "LIMIT"]), error: z.string().max(300) });

export async function manageAgentSettings(input: unknown): Promise<AgentAdminResult> {
  let actorAccountId: string;
  try { actorAccountId = (await requireGlobalSuperAdministrator()).context.accountId; }
  catch { return { ok: false, error: "仅在职超级管理员可以管理 Agent", code: "DENIED" }; }
  const parsed = adminCommandSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "配置格式无效，请检查必填项、模型名称和 API 地址", code: "INVALID" };
  try {
    const url = new URL("/internal/agent/v1/admin", agentEndpoint("AGENT_ADMIN_URL"));
    const response = await fetch(url, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${agentSecret("AGENT_ADMIN_SECRET")}` },
      body: JSON.stringify({ actorAccountId, command: parsed.data }),
    });
    // The bounded list can contain 20 profiles with Unicode prompts and model names.
    const body = await readLimitedJsonResponse(response, 2_000_000);
    if (!response.ok) {
      const failure = serviceErrorSchema.safeParse(body);
      if (failure.success) return { ok: false, error: failure.data.error, code: failure.data.code === "LIMIT" ? "INVALID" : failure.data.code };
      throw new Error();
    }
    return { ok: true, settings: settingsViewSchema.parse(body) };
  } catch {
    logger.warn("agent.admin.unavailable", { module: "agent", action: parsed.data.action });
    return { ok: false, error: "Agent 配置服务暂不可用，请检查独立服务是否已启动后重试", code: "UNAVAILABLE" };
  }
}
