import { setTimeout as delay } from "node:timers/promises";
import { agentDatabaseUrl, agentEnabled, agentEndpoint, agentSecret } from "../lib/agent/config";
import { assertAgentDatabase, createAgentPool } from "../lib/agent/database";
import { createAgentServer, postAgentJson } from "../lib/agent/http";
import { AgentRuntime } from "../lib/agent/runtime";
import { AgentStore } from "../lib/agent/store";
import { logger } from "../lib/logger";
import { AgentSettings } from "../lib/agent/settings";
import { AgentSecretBox } from "../lib/agent/settings-secrets";
import { AgentError } from "../lib/agent/contracts";

async function main() {
  if (!agentEnabled()) { logger.info("agent.runtime.disabled", { module: "agent" }); return; }
  const pool = createAgentPool(agentDatabaseUrl());
  pool.on("error", () => logger.error("agent.database.unavailable", { module: "agent" }));
  const shutdown = new AbortController();
  let stopping = false;
  const running = new Set<Promise<void>>();
  const store = new AgentStore(pool);
  const gatewayUrl = new URL("/internal/agent/v1/gateway", agentEndpoint("AGENT_GATEWAY_URL"));
  const secret = agentSecret("AGENT_SERVICE_SECRET");
  const adminSecret = agentSecret("AGENT_ADMIN_SECRET");
  const encryptionKey = agentSecret("AGENT_CONFIG_ENCRYPTION_KEY");
  if (new Set([secret, adminSecret, encryptionKey]).size !== 3) throw new AgentError("INVALID", "Agent 服务、管理与加密密钥必须不同");
  const settings = new AgentSettings(pool, new AgentSecretBox(encryptionKey));
  const runtime = new AgentRuntime(store, (request, signal) => postAgentJson(gatewayUrl, secret, request, signal), async () => { throw new AgentError("UNAVAILABLE", "请先配置助手"); }, () => agentEnabled() && !stopping, settings);
  const server = createAgentServer({ secret, path: "/internal/agent/v1/events", maxConcurrent: 2, enabled: () => agentEnabled() && !stopping, handle: (body) => runtime.accept(body) });
  const adminServer = createAgentServer({ secret: adminSecret, path: "/internal/agent/v1/admin", maxConcurrent: 2, enabled: () => !stopping, handle: (body) => settings.handle(body) });
  const stop = () => { stopping = true; shutdown.abort(); server.close(); adminServer.close(); };
  process.once("SIGTERM", stop); process.once("SIGINT", stop);
  try {
    await assertAgentDatabase(pool);
    await pool.query("SELECT id FROM agent_control WHERE id=1");
    await pool.query("SELECT id FROM agent_settings WHERE id=1");
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(3011, process.env.AGENT_LISTEN_HOST ?? "127.0.0.1", resolve); });
    await new Promise<void>((resolve, reject) => { adminServer.once("error", reject); adminServer.listen(3013, process.env.AGENT_LISTEN_HOST ?? "127.0.0.1", resolve); });
    logger.info("agent.runtime.started", { module: "agent" });
    let maintenanceAt = 0;
    while (!stopping) {
      try {
        if (Date.now() > maintenanceAt) { await store.maintenance(); maintenanceAt = Date.now() + 60_000; }
        while (running.size < 2) {
          const event = await store.claimEvent();
          if (!event) break;
          const work = runtime.execute(event, shutdown.signal).catch(() => logger.error("agent.run.storage_failed", { module: "agent" })).finally(() => { running.delete(work); });
          running.add(work);
        }
        await runtime.deliver();
      } catch { logger.warn("agent.worker.unavailable", { module: "agent" }); }
      if (!stopping) await delay(500);
    }
  } finally {
    stop(); await Promise.allSettled([...running]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => adminServer.close(() => resolve()));
    await pool.end();
  }
}

main().catch(() => { logger.error("agent.runtime.start_failed", { module: "agent" }); process.exitCode = 1; });
