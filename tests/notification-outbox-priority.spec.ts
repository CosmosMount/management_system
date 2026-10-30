// @playwright-project node-db
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";
import type { NotificationOutbox } from "@prisma/client";
import type { NotificationChannelResolver } from "../lib/notification-channel-adapter";
import { drainNotificationOutboxWithResolver, enqueueNotification } from "../lib/notification-outbox";
import { prisma } from "../lib/prisma";

const CARD_CHANNEL = "playwright-priority-cards";
const NORMAL_CHANNEL = "playwright-priority-normal";
const originalDisabled = process.env.NOTIFICATION_DELIVERY_DISABLED;

test.beforeEach(async () => {
  expect(new URL(process.env.DATABASE_URL!).pathname).toMatch(/_test$/);
  process.env.NOTIFICATION_DELIVERY_DISABLED = "false";
});
test.afterEach(async () => {
  if (originalDisabled === undefined) delete process.env.NOTIFICATION_DELIVERY_DISABLED;
  else process.env.NOTIFICATION_DELIVERY_DISABLED = originalDisabled;
  await prisma.notificationOutbox.deleteMany({ where: { channel: { in: [CARD_CHANNEL, NORMAL_CHANNEL] } } });
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}
function resolver(send: (row: NotificationOutbox) => Promise<void>): NotificationChannelResolver {
  return (channel) => ({
    channel,
    resolveRecipientPlan: async () => ({ supported: false }),
    sendToRecipient: async () => { throw new Error("Synthetic adapter does not send to Feishu"); },
    sendComposite: send,
  });
}
async function enqueue(channel = CARD_CHANNEL, priority = 0, deliveryMode: "DIRECT" | "AGGREGATED" = "DIRECT") {
  const eventKey = `playwright:priority:${randomUUID()}`;
  await enqueueNotification({ eventKey, channel, type: "fixture", payload: {}, priority, deliveryMode });
  return eventKey;
}

test("interactive delivery finishes while an ordinary notification is blocked and skips aggregated work", async () => {
  const ordinary = await enqueue(NORMAL_CHANNEL);
  const card = await enqueue(CARD_CHANNEL, 20);
  const aggregated = await enqueue(CARD_CHANNEL, 20, "AGGREGATED");
  const started = deferred();
  const release = deferred();
  const delivered: string[] = [];
  const resolve = resolver(async (row) => {
    if (row.eventKey === ordinary) { started.resolve(); await release.promise; }
    delivered.push(row.eventKey);
  });
  const ordinaryDrain = drainNotificationOutboxWithResolver(resolve, 50, { directChannels: [NORMAL_CHANNEL] });
  try {
    await started.promise;
    process.env.NOTIFICATION_DELIVERY_DISABLED = "true";
    expect(await drainNotificationOutboxWithResolver(resolve, 50, { directChannels: [CARD_CHANNEL], concurrency: 4 })).toBe(0);
    expect(delivered).toEqual([]);
    process.env.NOTIFICATION_DELIVERY_DISABLED = "false";
    expect(await drainNotificationOutboxWithResolver(resolve, 50, { directChannels: [CARD_CHANNEL], concurrency: 4 })).toBe(1);
    expect(delivered).toEqual([card]);
    expect(await prisma.notificationOutbox.findUniqueOrThrow({ where: { eventKey: ordinary } })).toMatchObject({ status: "PROCESSING", priority: 0 });
    expect(await prisma.notificationOutbox.findUniqueOrThrow({ where: { eventKey: aggregated } })).toMatchObject({ status: "PENDING", attempts: 0 });
  } finally {
    release.resolve();
    await ordinaryDrain;
  }
});

test("bounded parallel delivery starts the operator feedback before older cards and retains retry state", async () => {
  const otherCards: string[] = [];
  for (let index = 0; index < 5; index++) otherCards.push(await enqueue(CARD_CHANNEL, 10));
  const operator = await enqueue(CARD_CHANNEL, 20);
  const release = deferred();
  const started: string[] = [];
  let active = 0;
  let maximum = 0;
  let failOnce = true;
  const resolve = resolver(async (row) => {
    started.push(row.eventKey);
    maximum = Math.max(maximum, ++active);
    try {
      await release.promise;
      if (row.eventKey === operator && failOnce) { failOnce = false; throw new Error("synthetic temporary failure"); }
    } finally { active--; }
  });
  const pending = drainNotificationOutboxWithResolver(resolve, 50, { directChannels: [CARD_CHANNEL], concurrency: 100 });
  try {
    await expect.poll(() => started.length).toBe(4);
    expect(started).toContain(operator);
    expect(maximum).toBe(4);
  } finally {
    release.resolve();
    await pending;
  }
  expect(new Set(started).size).toBe(6);
  expect(maximum).toBe(4);
  expect(await prisma.notificationOutbox.findUniqueOrThrow({ where: { eventKey: operator } })).toMatchObject({ status: "FAILED", attempts: 1, priority: 20, lastError: "synthetic temporary failure" });
  await prisma.notificationOutbox.update({ where: { eventKey: operator }, data: { nextRunAt: new Date(0) } });
  expect(await drainNotificationOutboxWithResolver(resolve, 50, { directChannels: [CARD_CHANNEL], concurrency: 4 })).toBe(1);
  expect(await prisma.notificationOutbox.findUniqueOrThrow({ where: { eventKey: operator } })).toMatchObject({ status: "SENT", attempts: 2, priority: 20 });
  expect(started.filter((key) => key === operator)).toHaveLength(2);
  expect(await prisma.notificationOutbox.count({ where: { eventKey: { in: otherCards }, status: "SENT", attempts: 1 } })).toBe(5);
});

test("overlapping interactive workers keep one delivery claim per outbox", async () => {
  const keys: string[] = [];
  for (let index = 0; index < 8; index++) keys.push(await enqueue(CARD_CHANNEL, 10));
  const calls: string[] = [];
  const resolve = resolver(async (row) => { calls.push(row.eventKey); });
  await Promise.all([
    drainNotificationOutboxWithResolver(resolve, 50, { directChannels: [CARD_CHANNEL], concurrency: 4 }),
    drainNotificationOutboxWithResolver(resolve, 50, { directChannels: [CARD_CHANNEL], concurrency: 4 }),
  ]);
  expect(calls.sort()).toEqual(keys.sort());
  expect(await prisma.notificationOutbox.count({ where: { eventKey: { in: keys }, status: "SENT", attempts: 1 } })).toBe(8);
});

test("priority migration preserves existing delivery history and defaults legacy rows to normal priority", async () => {
  const source = new URL(process.env.DATABASE_URL!);
  expect(["localhost", "127.0.0.1", "[::1]"]).toContain(source.hostname);
  expect(source.pathname).toMatch(/_test$/);
  // A transaction-local legacy table exercises the additive migration against existing rows.
  // PostgreSQL resolves the migration's unqualified table to pg_temp, leaving public intact.
  const client = new Client({ connectionString: source.toString() });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(`CREATE TEMP TABLE "NotificationOutbox" (
      id TEXT PRIMARY KEY, "eventKey" TEXT NOT NULL, channel TEXT NOT NULL,
      status TEXT NOT NULL, "createdAt" TIMESTAMP NOT NULL,
      attempts INTEGER NOT NULL, "lastError" TEXT NOT NULL, payload TEXT NOT NULL
    ) ON COMMIT DROP`);
    await client.query(`INSERT INTO pg_temp."NotificationOutbox" VALUES
      ('existing', 'existing-event', 'project-management', 'FAILED', '2026-10-30', 3, 'preserve retry', '{"existing":true}')`);
    const before = await client.query<Record<string, unknown>>('SELECT * FROM pg_temp."NotificationOutbox"');
    const sql = await readFile(path.join(process.cwd(), "prisma/migrations/20261031020000_notification_delivery_priority/migration.sql"), "utf8");
    await client.query(sql);
    const after = await client.query<Record<string, unknown>>('SELECT * FROM pg_temp."NotificationOutbox"');
    expect(after.rows).toEqual(before.rows.map((row) => ({ ...row, priority: 0 })));
    await client.query('UPDATE pg_temp."NotificationOutbox" SET priority = 20 WHERE id = $1', ["existing"]);
    expect((await client.query('SELECT priority FROM pg_temp."NotificationOutbox"')).rows).toEqual([{ priority: 20 }]);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
