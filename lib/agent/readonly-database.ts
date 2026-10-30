import { Client } from "pg";
import { AgentError } from "./contracts";

export function readonlyBusinessUrl(value: string): string {
  const url = new URL(value);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new AgentError("INVALID", "Agent 业务网关需要只读 PostgreSQL 连接");
  url.searchParams.set("options", "-c default_transaction_read_only=on -c statement_timeout=2000 -c lock_timeout=100");
  return url.toString();
}

export async function assertReadonlyBusinessDatabase(connectionString: string): Promise<void> {
  const client = new Client({ connectionString, connectionTimeoutMillis: 2000 });
  try {
    await client.connect();
    const result = await client.query<{ unsafe: boolean; readonly: string }>(`
      SELECT (
        r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls
        OR has_database_privilege(current_database(),'CREATE') OR has_schema_privilege('public','CREATE')
        OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member=r.oid)
        OR EXISTS (
          SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
          AND c.relkind IN ('r','p','v','m','f')
          AND (c.relowner=r.oid OR has_table_privilege(c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
            OR has_any_column_privilege(c.oid,'INSERT,UPDATE,REFERENCES'))
        )
      ) unsafe, current_setting('transaction_read_only') readonly
      FROM pg_roles r WHERE rolname=current_user
    `);
    if (result.rows.length !== 1 || result.rows[0].unsafe || result.rows[0].readonly !== "on") throw new AgentError("DENIED", "Agent 业务账号必须是无写权限的独立只读账号");
  } finally { await client.end(); }
}
