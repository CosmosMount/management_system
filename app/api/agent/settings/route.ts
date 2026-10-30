import { NextRequest } from "next/server";
import { manageAgentSettings } from "@/app/actions/agentSettings";
import { appOriginFromHostHeaders } from "@/lib/app-origin";
import type { AgentAdminResult } from "@/lib/agent/settings-contracts";

export const dynamic = "force-dynamic";

function response(result: AgentAdminResult) {
  const status = result.ok ? 200 : result.code === "DENIED" ? 403 : result.code === "UNAVAILABLE" ? 503 : result.code === "CONFLICT" ? 409 : 400;
  return Response.json(result, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  return response(await manageAgentSettings({ action: "get" }));
}

export async function POST(request: NextRequest) {
  const origin = appOriginFromHostHeaders(request.headers);
  if (!origin || request.headers.get("origin") !== origin || !request.headers.get("content-type")?.startsWith("application/json")) {
    return response({ ok: false, error: "请从本站管理员页面提交配置", code: "DENIED" });
  }
  if (Number(request.headers.get("content-length") ?? 0) > 64_000) return response({ ok: false, error: "配置内容过长", code: "INVALID" });
  let input: unknown;
  try {
    const reader = request.body?.getReader();
    if (!reader) throw new Error();
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 64_000) { await reader.cancel(); throw new Error(); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch { return response({ ok: false, error: "配置内容无法读取，请检查后重试", code: "INVALID" }); }
  return response(await manageAgentSettings(input));
}
