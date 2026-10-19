import { mock } from "node:test";

// Only for sequential service calls in the test worker; the controlled Next.js
// server keeps its real clock for browser submissions.
export async function withFixedServerClock<T>(
  now: string,
  action: () => Promise<T>,
): Promise<T> {
  mock.timers.enable({ apis: ["Date"], now: new Date(now) });
  try {
    return await action();
  } finally {
    mock.timers.reset();
  }
}
