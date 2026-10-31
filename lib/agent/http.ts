import { createServer, type IncomingMessage } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { AgentError, AgentNotStartedError } from "./contracts";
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

export function createAgentServer(options: { secret: string; path: string; maxConcurrent: number; maxConcurrentReplies?: number; enabled(): boolean; handle(body: unknown): Promise<unknown> }) {
  let active = 0; let replies = 0; let reading = 0;
  const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    if (request.url === "/health" && request.method === "GET") {
      response.end(JSON.stringify({ enabled: options.enabled() })); return;
    }
    if (request.method !== "POST" || request.url !== options.path) { response.writeHead(404).end(); return; }
    if (!sameSecret(request.headers.authorization ?? "", `Bearer ${options.secret}`)) { response.writeHead(401).end(); return; }
    if (!options.enabled()) { response.writeHead(503).end(); return; }
    const refuseAdmission = () => { response.writeHead(429).end(JSON.stringify({ code: "BUSY", dispatch: "not_started" })); };
    // Bound body readers as well as handlers. Gateway replies have a separate
    // budget so slow Feishu transport cannot consume identity/read capacity.
    const partitioned = options.maxConcurrentReplies !== undefined;
    if (reading >= options.maxConcurrent + (options.maxConcurrentReplies ?? 0) || (!partitioned && active + reading >= options.maxConcurrent)) {
      refuseAdmission(); return;
    }
    let pool: "control" | "reply" | undefined;
    try {
      let body: unknown;
      reading += 1;
      try { body = await readJson(request); }
      finally { reading -= 1; }
      const isReply = partitioned && typeof body === "object" && body !== null && "action" in body && body.action === "reply";
      if (isReply ? replies >= options.maxConcurrentReplies! : active >= options.maxConcurrent) { refuseAdmission(); return; }
      if (isReply) { replies += 1; pool = "reply"; }
      else { active += 1; pool = "control"; }
      const result = await options.handle(body);
      response.end(JSON.stringify(result));
    } catch (error) {
      const known = error instanceof AgentError;
      const code = known ? error.code : error instanceof z.ZodError ? "INVALID" : "UNAVAILABLE";
      logger.warn("agent.http.rejected", { module: "agent", code });
      response.statusCode = serviceErrors[code].status;
      response.end(JSON.stringify({ error: known ? error.message : serviceErrors[code].message, code }));
    } finally {
      if (pool === "reply") replies -= 1;
      else if (pool === "control") active -= 1;
    }
  });
  server.requestTimeout = 5000; server.headersTimeout = 5000; server.keepAliveTimeout = 1000;
  return server;
}

const serviceErrorSchema = z.object({ code: z.enum(["DENIED", "INVALID", "UNAVAILABLE", "CONFLICT", "LIMIT", "BUSY"]), dispatch: z.literal("not_started").optional() });
const serviceErrors = {
  DENIED: { status: 403, message: "当前身份或权限已失效，请重新发送消息" },
  INVALID: { status: 400, message: "请求格式无效" },
  UNAVAILABLE: { status: 503, message: "Agent 服务暂时不可用" },
  CONFLICT: { status: 400, message: "请求状态已变化，请重新发送消息" },
  LIMIT: { status: 400, message: "请求超出限制，请稍后重试或缩小范围" },
  BUSY: { status: 429, message: "Agent 服务繁忙，请稍后重试" },
} as const;

export async function postAgentJson(url: URL, secret: string, body: unknown, signal = AbortSignal.timeout(5000)): Promise<unknown> {
  const serialized = JSON.stringify(body);
  const backoff = [200, 400, 800, 1600];
  for (let attempt = 0; ; attempt += 1) {
    signal.throwIfAborted();
    const response = await fetch(url, { method: "POST", redirect: "error", signal, headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: serialized });
    if (response.ok) {
      try { return await readLimitedJsonResponse(response, 256_000); }
      catch { throw new AgentError("UNAVAILABLE", serviceErrors.UNAVAILABLE.message); }
    }
    const parsed = serviceErrorSchema.safeParse(await readLimitedJsonResponse(response, 4096).catch(() => null));
    if (parsed.success && serviceErrors[parsed.data.code].status === response.status) {
      if (parsed.data.code === "BUSY" && parsed.data.dispatch === "not_started") {
        if (attempt === backoff.length) throw new AgentNotStartedError();
        await delay(backoff[attempt], undefined, { signal });
        continue;
      }
      throw new AgentError(parsed.data.code, serviceErrors[parsed.data.code].message);
    }
    const code = response.status === 403 ? "DENIED" : "UNAVAILABLE";
    throw new AgentError(code, serviceErrors[code].message);
  }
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
