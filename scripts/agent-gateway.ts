import { agentEnabled, agentSecret, requiredAgentEnv } from "../lib/agent/config";
import { createAgentServer } from "../lib/agent/http";
import { assertReadonlyBusinessDatabase, readonlyBusinessUrl } from "../lib/agent/readonly-database";
import { logger } from "../lib/logger";
import { AgentError } from "../lib/agent/contracts";

async function main() {
  if (!agentEnabled()) { logger.info("agent.gateway.disabled", { module: "agent" }); return; }
  const serviceSecret = agentSecret("AGENT_SERVICE_SECRET");
  const ingressSecret = agentSecret("AGENT_INGRESS_SECRET");
  if (serviceSecret === ingressSecret) throw new AgentError("INVALID", "Agent 服务密钥与消息签名密钥必须不同");
  // Set the dedicated read-only connection before importing any existing query module.
  const connectionString = readonlyBusinessUrl(requiredAgentEnv("AGENT_BUSINESS_READONLY_DATABASE_URL"));
  await assertReadonlyBusinessDatabase(connectionString);
  process.env.DATABASE_URL = connectionString;
  const { handleAgentGateway } = await import("../lib/agent/gateway");
  const { prisma } = await import("../lib/prisma");
  const config = {
    ingressSecret, appId: requiredAgentEnv("FEISHU_NOTIFICATION_APP_ID"),
    oauthAppId: requiredAgentEnv("FEISHU_APP_ID"), tenantKey: requiredAgentEnv("AGENT_FEISHU_TENANT_KEY"),
    appOrigin: new URL(requiredAgentEnv("NEXT_PUBLIC_APP_URL")).origin,
  };
  const server = createAgentServer({ secret: serviceSecret, path: "/internal/agent/v1/gateway", maxConcurrent: 2, maxConcurrentReplies: 1, enabled: agentEnabled, handle: (body) => handleAgentGateway(body, config) });
  const stop = () => { process.env.AGENT_ENABLED = "false"; server.close(() => { void prisma.$disconnect(); }); };
  process.once("SIGTERM", stop); process.once("SIGINT", stop);
  server.listen(3012, process.env.AGENT_LISTEN_HOST ?? "127.0.0.1");
  server.on("error", () => { logger.error("agent.gateway.listen_failed", { module: "agent" }); stop(); process.exitCode = 1; });
  logger.info("agent.gateway.started", { module: "agent" });
}

main().catch((error: unknown) => { logger.error("agent.gateway.start_failed", { module: "agent", message: error instanceof AgentError ? error.message : "业务只读网关启动失败，请检查配置和数据库连接" }); process.exitCode = 1; });
