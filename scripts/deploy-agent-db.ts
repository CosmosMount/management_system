import { agentDatabaseUrl } from "../lib/agent/config";
import { createAgentPool, migrateAgentDatabase } from "../lib/agent/database";
import { logger } from "../lib/logger";

async function main() {
  const pool = createAgentPool(agentDatabaseUrl());
  try { await migrateAgentDatabase(pool); logger.info("agent.database.migrated", { module: "agent" }); }
  finally { await pool.end(); }
}

main().catch(() => { logger.error("agent.database.migration_failed", { module: "agent" }); process.exitCode = 1; });
