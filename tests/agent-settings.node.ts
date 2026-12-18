import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { AgentSecretBox } from "../lib/agent/settings-secrets";
import { adminCommandSchema, modelBaseUrlSchema, settingsViewSchema } from "../lib/agent/settings-contracts";

test("Agent 模型密钥随机加密、绑定助手，拒绝篡改和错误主密钥", () => {
  const box = new AgentSecretBox("synthetic-encryption-key-".repeat(3));
  const id = randomUUID(); const key = "synthetic-api-key";
  const first = box.encrypt(key, id); const second = box.encrypt(key, id);
  assert.notEqual(first, second);
  assert.equal(box.decrypt(first, id), key);
  assert.equal(first.includes(key), false);
  assert.throws(() => box.decrypt(first, randomUUID()));
  assert.throws(() => new AgentSecretBox("another-key-".repeat(4)).decrypt(first, id));
  const parts = first.split("."); parts[3] = Buffer.from("tampered").toString("base64url");
  assert.throws(() => box.decrypt(parts.join("."), id));
});

test("Agent 管理配置拒绝非安全地址、任意字段和过大的模型列表", () => {
  for (const url of ["http://external.invalid/v1", "https://key:secret@example.com/v1", "https://example.com/v1?api_key=secret", "https://example.com/v1#secret", "https://example.com/v1/chat/completions", "file:///tmp/key"]) {
    assert.equal(modelBaseUrlSchema.safeParse(url).success, false, url);
  }
  assert.equal(modelBaseUrlSchema.parse("https://example.com/v1/"), "https://example.com/v1");
  assert.equal(adminCommandSchema.safeParse({ action: "activate", version: 0, profileId: randomUUID(), model: "test", actorAccountId: randomUUID() }).success, false);
  assert.equal(adminCommandSchema.safeParse({ action: "save", version: 0, profile: { name: "助手", baseUrl: "https://example.com/v1", models: ["model", "model"], instructions: "", apiKey: "test" } }).success, false);
  assert.equal(settingsViewSchema.safeParse({ version: 0, enabled: false, activeProfileId: null, activeModel: null, profiles: [{ id: randomUUID(), name: "助手", baseUrl: "https://example.com", models: ["model"], instructions: "", hasApiKey: true, verifiedModels: [], encryptedKey: "must-not-return" }] }).success, false);
});
