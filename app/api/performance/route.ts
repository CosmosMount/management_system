import { logger } from "@/lib/logger";
import {
  createPerformanceRateLimit, performanceMetricSchema, performanceRequestPreflight, readPerformanceBody,
} from "@/lib/performance-metrics-server";

export const dynamic = "force-dynamic";
const allowRequest = createPerformanceRateLimit();

function response(status: number) {
  return new Response(status === 204 ? null : JSON.stringify({ error: "性能指标暂不可接收" }), {
    status,
    headers: { "Cache-Control": "no-store, max-age=0", ...(status === 204 ? {} : { "Content-Type": "application/json; charset=utf-8" }) },
  });
}

export async function POST(request: Request) {
  const status = performanceRequestPreflight(request, process.env.PERFORMANCE_SAMPLE_RATE);
  if (status !== null) return response(status);
  // Global per-process cap bounds parsing/log volume without retaining IPs or
  // users. Multi-instance deployments multiply this ceiling by process count.
  if (!allowRequest()) return response(429);
  let body: unknown;
  try {
    body = await readPerformanceBody(request);
  } catch {
    return response(400);
  }
  const parsed = performanceMetricSchema.safeParse(body);
  if (!parsed.success) return response(400);
  const metric = parsed.data;
  logger.info("performance.web_vital", {
    module: "performance", action: "recordWebVital",
    // Explicitly override inherited business context to keep this anonymous.
    requestId: undefined, actorOpenId: undefined, actorName: undefined,
    entityType: undefined, entityId: undefined,
    name: metric.name, value: metric.value, route: metric.route,
    device: metric.device, network: metric.network, version: metric.version,
  });
  return response(204);
}
