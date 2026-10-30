import { Pool, type PoolClient } from "pg";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { AgentError } from "./contracts";

export function createAgentPool(connectionString: string): Pool {
  const pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 2000, idleTimeoutMillis: 10000, options: "-c statement_timeout=3000 -c lock_timeout=500" });
  return pool;
}

export async function assertAgentDatabase(client: Pick<PoolClient, "query">): Promise<void> {
  // information_schema hides tables the role cannot read, which would miss a misrouted connection.
  const result = await client.query<{ business: boolean }>(`SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('Account','PurchaseOrder','Task','_prisma_migrations')) AS business`);
  if (result.rows[0]?.business) throw new AgentError("INVALID", "拒绝在业务数据库中使用 Agent 存储");
}

export async function migrateAgentDatabase(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await assertAgentDatabase(client);
    await client.query("SELECT pg_advisory_xact_lock(863124, 1)");
    await client.query("CREATE TABLE IF NOT EXISTS agent_migration (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
    const directory = path.join(process.cwd(), "prisma/agent-migrations");
    for (const name of (await readdir(directory)).filter((name) => /^\d+_[a-z_]+\.sql$/.test(name)).sort()) {
      const sql = await readFile(path.join(directory, name), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const previous = await client.query<{ checksum: string }>("SELECT checksum FROM agent_migration WHERE name=$1", [name]);
      if (previous.rows.length) {
        if (previous.rows[0].checksum !== checksum) throw new AgentError("INVALID", "已应用的 Agent 迁移发生变化");
        continue;
      }
      await client.query(sql);
      await client.query("INSERT INTO agent_migration(name,checksum) VALUES ($1,$2)", [name, checksum]);
    }
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}
