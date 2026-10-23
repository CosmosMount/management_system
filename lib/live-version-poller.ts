// Only concurrent requests are shared. No permission/version value survives a
// completed request, route change or login session in a client-side cache.
const inFlight = new Map<string, Promise<string | null>>();

export function requestLiveVersion(url: string): Promise<string | null> {
  const existing = inFlight.get(url);
  if (existing) return existing;
  const request = (async () => {
    const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
    if (!response.ok || response.redirected || !response.headers.get("content-type")?.includes("application/json")) return null;
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || !("version" in payload) || typeof payload.version !== "string") return null;
    return payload.version || null;
  })();
  inFlight.set(url, request);
  // Use both handlers instead of an ignored finally promise (which could
  // otherwise produce an unhandled rejection on a network failure).
  void request.then(() => inFlight.delete(url), () => inFlight.delete(url));
  return request;
}
