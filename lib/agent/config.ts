import { AgentError } from "./contracts";

export function requiredAgentEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new AgentError("UNAVAILABLE", `缺少 Agent 配置：${name}`);
  return value;
}

export function agentSecret(name: string): string {
  const value = requiredAgentEnv(name);
  if (value.length < 32) throw new AgentError("UNAVAILABLE", "Agent 服务密钥至少需要 32 个字符");
  return value;
}

export function agentEnabled(): boolean { return process.env.AGENT_ENABLED === "true"; }

export function agentEndpoint(name: string): URL {
  const url = new URL(requiredAgentEnv(name));
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new AgentError("INVALID", "Agent 服务地址配置无效");
  }
  return url;
}

export function agentDatabaseUrl(): string {
  const value = requiredAgentEnv("AGENT_DATABASE_URL");
  const url = new URL(value);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new AgentError("INVALID", "Agent 需要独立 PostgreSQL 数据库");
  for (const name of ["DATABASE_URL", "AGENT_BUSINESS_READONLY_DATABASE_URL"]) {
    const other = process.env[name];
    if (other) {
      const parsed = new URL(other);
      if (parsed.hostname === url.hostname && (parsed.port || "5432") === (url.port || "5432") && parsed.pathname === url.pathname) {
        throw new AgentError("INVALID", "Agent 数据库不得与业务数据库相同");
      }
    }
  }
  return value;
}
