import { createServer, type IncomingMessage } from "node:http";
import { AgentError } from "./contracts";
import { sameSecret } from "./security";
import { logger } from "@/lib/logger";

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []; let length = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > 256_000) throw new AgentError("LIMIT", "消息过长");
    chunks.push(buffer);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new AgentError("INVALID", "请求格式无效"); }
}

export function createAgentServer(options: { secret: string; path: string; maxConcurrent: number; enabled(): boolean; handle(body: unknown): Promise<unknown> }) {
  let active = 0;
  const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    if (request.url === "/health" && request.method === "GET") {
      response.end(JSON.stringify({ enabled: options.enabled() })); return;
    }
    if (request.method !== "POST" || request.url !== options.path) { response.writeHead(404).end(); return; }
    if (!sameSecret(request.headers.authorization ?? "", `Bearer ${options.secret}`)) { response.writeHead(401).end(); return; }
    if (!options.enabled() || active >= options.maxConcurrent) { response.writeHead(503).end(); return; }
    active += 1;
    try {
      const result = await options.handle(await readJson(request));
      response.end(JSON.stringify(result));
    } catch (error) {
      const known = error instanceof AgentError;
      logger.warn("agent.http.rejected", { module: "agent", code: known ? error.code : "INVALID_OR_INTERNAL" });
      response.statusCode = known && error.code === "DENIED" ? 403 : known && error.code === "UNAVAILABLE" ? 503 : 400;
      response.end(JSON.stringify({ error: known ? error.message : "请求无法处理，请稍后重试", code: known ? error.code : "INVALID" }));
    } finally { active -= 1; }
  });
  server.requestTimeout = 5000; server.headersTimeout = 5000; server.keepAliveTimeout = 1000;
  return server;
}

export async function postAgentJson(url: URL, secret: string, body: unknown, signal = AbortSignal.timeout(5000)): Promise<unknown> {
  const response = await fetch(url, { method: "POST", redirect: "error", signal, headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  if (!response.ok) throw new AgentError(response.status === 403 ? "DENIED" : "UNAVAILABLE", response.status === 403 ? "当前身份或权限已失效，请重新发送消息" : "Agent 服务暂时不可用");
  return readLimitedJsonResponse(response, 256_000);
}

export async function readLimitedJsonResponse(response: Response, limit: number): Promise<unknown> {
  if (!response.body) throw new AgentError("INVALID", "服务返回了空内容");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) { await reader.cancel(); throw new AgentError("LIMIT", "查询内容过多，请缩小范围"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}
