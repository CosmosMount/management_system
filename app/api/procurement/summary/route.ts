import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { TEAM_OPTIONS } from "@/lib/constants";
import { getSummaryExportRows } from "@/lib/procurement-summary-query";
import { createServerTiming } from "@/lib/server-timing";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const timing = createServerTiming();
  const session = await timing.measure("auth", () => auth());
  if (!session?.user?.openId) return NextResponse.json({ error: "请先登录" }, { status: 401, headers });
  const team = new URL(request.url).searchParams.get("team") ?? "";
  if (team && !(TEAM_OPTIONS as readonly string[]).includes(team)) {
    return NextResponse.json({ error: "请选择有效车组" }, { status: 400, headers });
  }
  try {
    const rows = await timing.measure("query", () => getSummaryExportRows(team));
    const response = await timing.measure("serialize", async () => NextResponse.json({ rows }, { headers }));
    response.headers.set("Server-Timing", timing.header());
    return response;
  } catch (error) {
    logger.error("procurement.summary.export_failed", { error });
    return NextResponse.json({ error: "采购明细加载失败，请稍后重试" }, { status: 500, headers });
  }
}
