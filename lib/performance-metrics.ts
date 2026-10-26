export const PERFORMANCE_METRIC_NAMES = ["LCP", "CLS", "INP", "FCP", "TTFB"] as const;
export const PERFORMANCE_DEVICES = ["narrow", "wide"] as const;
export const PERFORMANCE_NETWORKS = ["slow-2g", "2g", "3g", "4g", "unknown"] as const;
export const PERFORMANCE_ROUTES = [
  "/", "/login", "/profile", "/feedback", "/admin", "/admin/system",
  "/admin/accounts", "/admin/budget-pools", "/admin/time-markers",
  "/procurement", "/procurement/new", "/procurement/list", "/procurement/pending",
  "/procurement/dashboard", "/procurement/summary", "/procurement/[id]", "/procurement/[id]/edit",
  "/materials", "/materials/new", "/materials/[id]", "/materials/scan/[id]",
  "/progress", "/progress/projects", "/progress/projects/new", "/progress/projects/[id]",
  "/progress/projects/[id]/edit", "/progress/tasks", "/progress/tasks/new", "/progress/tasks/[id]",
  "/progress/tasks/[id]/edit", "/progress/tasks/[id]/revisions/new",
  "/progress/tasks/[id]/revisions/[id]/edit", "/progress/meetings", "/progress/meetings/new",
  "/progress/meetings/[id]", "/progress/meetings/[id]/edit", "/progress/meetings/templates/new",
  "/progress/meetings/templates/[id]/edit", "/progress/resources", "/progress/kanban",
  "/progress/approvals", "/progress/notifications",
] as const;

export type PerformanceMetricName = typeof PERFORMANCE_METRIC_NAMES[number];
export type PerformanceRoute = typeof PERFORMANCE_ROUTES[number];
export type PerformanceMetricPayload = {
  name: PerformanceMetricName;
  value: number;
  route: PerformanceRoute;
  device: typeof PERFORMANCE_DEVICES[number];
  network: typeof PERFORMANCE_NETWORKS[number];
  version: string;
};

const staticRoutes = new Set<string>(PERFORMANCE_ROUTES.filter((route) => !route.includes("[id]")));
const dynamicRoutes = PERFORMANCE_ROUTES.filter((route) => route.includes("[id]")).map((route) => ({
  route,
  pattern: new RegExp(`^${route.replaceAll("[id]", "[A-Za-z0-9_-]{1,128}")}$`),
}));

export function performanceRoute(pathname: string): PerformanceRoute | null {
  // Unknown routes, URLs, queries and hashes are dropped, never logged as paths.
  if (pathname.length > 512 || /[?#%\\]/.test(pathname)) return null;
  if (staticRoutes.has(pathname)) return pathname as PerformanceRoute;
  return dynamicRoutes.find(({ pattern }) => pattern.test(pathname))?.route ?? null;
}

export function performanceSampleRate(value: string | undefined): number {
  if (!value?.trim()) return 0;
  const rate = Number(value);
  return Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : 0;
}

export function performanceMetricName(name: string): name is PerformanceMetricName {
  return (PERFORMANCE_METRIC_NAMES as readonly string[]).includes(name);
}

export function claimPerformanceMetric(sent: Set<PerformanceMetricName>, name: string, value: number): name is PerformanceMetricName {
  if (!performanceMetricName(name) || !Number.isFinite(value) || value < 0 || sent.has(name)) return false;
  // Without transmitting correlation identifiers, later lifecycle updates would
  // count the same document repeatedly in percentile aggregation.
  sent.add(name);
  return true;
}

export function performanceNetwork(effectiveType: unknown): PerformanceMetricPayload["network"] {
  return typeof effectiveType === "string" && (PERFORMANCE_NETWORKS as readonly string[]).includes(effectiveType)
    ? effectiveType as PerformanceMetricPayload["network"]
    : "unknown";
}
