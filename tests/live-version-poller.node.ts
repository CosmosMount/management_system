import assert from "node:assert/strict";
import test from "node:test";
import { requestLiveVersion } from "../lib/live-version-poller";

test("live versions share only in-flight requests and never reuse completed authorization results", async () => {
  const original = globalThis.fetch;
  let complete!: (value: Response) => void;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return new Promise<Response>((resolve) => { complete = resolve; }); };
  try {
    const first = requestLiveVersion("/api/live-version?scope=profile");
    const duplicate = requestLiveVersion("/api/live-version?scope=profile");
    assert.equal(calls, 1);
    complete(Response.json({ version: "first" }));
    assert.deepEqual(await Promise.all([first, duplicate]), ["first", "first"]);
    const next = requestLiveVersion("/api/live-version?scope=profile");
    assert.equal(calls, 2);
    complete(Response.json({ error: "未登录" }, { status: 401 }));
    assert.equal(await next, null);
  } finally { globalThis.fetch = original; }
});

test("a failed live-version request is evicted and different scopes stay separate", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("offline"); };
  try {
    await assert.rejects(requestLiveVersion("/api/live-version?scope=profile"), /offline/);
    await assert.rejects(requestLiveVersion("/api/live-version?scope=profile"), /offline/);
    await assert.rejects(requestLiveVersion("/api/live-version?scope=procurement"), /offline/);
    assert.equal(calls, 3);
  } finally { globalThis.fetch = original; }
});
