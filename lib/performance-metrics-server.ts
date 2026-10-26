import { z } from "zod";
import { appOriginFromHostHeaders, isAllowedAppOrigin } from "./app-origin";
import { isFrontendVersion } from "./frontend-version";
import {
  PERFORMANCE_DEVICES, PERFORMANCE_METRIC_NAMES, PERFORMANCE_NETWORKS, PERFORMANCE_ROUTES,
  performanceSampleRate,
} from "./performance-metrics";

export const PERFORMANCE_MAX_BODY_BYTES = 1024;
export const PERFORMANCE_MAX_REQUESTS_PER_MINUTE = 120;

export const performanceMetricSchema = z.object({
  name: z.enum(PERFORMANCE_METRIC_NAMES),
  value: z.number().finite().min(0).max(600_000),
  route: z.enum(PERFORMANCE_ROUTES),
  device: z.enum(PERFORMANCE_DEVICES),
  network: z.enum(PERFORMANCE_NETWORKS),
  version: z.string().max(64).refine(isFrontendVersion),
}).strict().refine((metric) => metric.name !== "CLS" || metric.value <= 100, { path: ["value"] });

export function createPerformanceRateLimit(limit = PERFORMANCE_MAX_REQUESTS_PER_MINUTE) {
  let windowStart = 0;
  let used = 0;
  return (now = Date.now()): boolean => {
    if (now < windowStart || now - windowStart >= 60_000) {
      windowStart = now;
      used = 0;
    }
    if (used >= limit) return false;
    used += 1;
    return true;
  };
}

export function performanceRequestPreflight(request: Request, sampleRate: string | undefined): number | null {
  const origin = appOriginFromHostHeaders(request.headers);
  if (!origin || !isAllowedAppOrigin(origin) || request.headers.get("origin") !== origin) return 403;
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return 403;
  if (performanceSampleRate(sampleRate) === 0) return 204;
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return 415;
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > PERFORMANCE_MAX_BODY_BYTES)) return 413;
  return null;
}

export async function readPerformanceBody(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let content = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { void reader.cancel().catch(() => {}); reject(new Error("指标请求超时")); }, 2000);
  });
  try {
    return await Promise.race([timeout, (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > PERFORMANCE_MAX_BODY_BYTES) throw new Error("指标请求过大");
        content += decoder.decode(value, { stream: true });
      }
      content += decoder.decode();
      return JSON.parse(content) as unknown;
    })()]);
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
  }
}
