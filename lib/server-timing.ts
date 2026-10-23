/** Request-local timings: only fixed operation names and elapsed milliseconds
 * leave the server. This is deliberately not a cache or a query/payload trace. */
export function createServerTiming() {
  const started = performance.now();
  const entries: Array<{ name: string; duration: number }> = [];
  return {
    async measure<T>(name: "auth" | "authorization" | "query" | "version" | "serialize", operation: () => Promise<T>): Promise<T> {
      const begin = performance.now();
      try { return await operation(); }
      finally { entries.push({ name, duration: performance.now() - begin }); }
    },
    header() {
      return [...entries, { name: "total", duration: performance.now() - started }]
        .map(({ name, duration }) => `${name};dur=${Math.max(0, duration).toFixed(1)}`).join(", ");
    },
  };
}
