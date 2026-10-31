// @playwright-project node-db
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";

test("timeline migration preserves legacy cards and adds empty navigation and asset state", async () => {
  const url = new URL(process.env.DATABASE_URL!);
  expect(["localhost", "127.0.0.1", "[::1]"]).toContain(url.hostname);
  expect(url.pathname).toMatch(/_test$/);
  const client = new Client({ connectionString: url.toString() });
  const schema = `timeline_${randomUUID().replaceAll("-", "")}`;
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}"`);
    await client.query(`CREATE TABLE "ProjectApprovalCard" (id TEXT PRIMARY KEY, snapshot JSONB NOT NULL, result JSONB, sequence INTEGER NOT NULL)`);
    await client.query(`INSERT INTO "ProjectApprovalCard" VALUES ('old', '{"title":"历史快照"}', '{"status":"APPROVED"}', 7)`);
    const before = (await client.query('SELECT * FROM "ProjectApprovalCard"')).rows;
    await client.query(await readFile(path.join(process.cwd(), "prisma/migrations/20261031030000_revision_approval_timeline/migration.sql"), "utf8"));
    expect((await client.query('SELECT * FROM "ProjectApprovalCard"')).rows).toEqual(before.map((row) => ({ ...row, timelinePage: 0, timelineViewVersion: 0, commentDraft: "" })));
    expect((await client.query('SELECT * FROM "ProjectApprovalTimelineAsset"')).rows).toEqual([]);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
