// @playwright-project node-db
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";

test("重装合并保留订单与角色历史，合并权限和预算且重复部署无漂移", async () => {
  test.setTimeout(300_000);
  const source = new URL(process.env.DATABASE_URL ?? "");
  if (!process.env.PLAYWRIGHT_DB_OWNERSHIP_TOKEN || !["localhost", "127.0.0.1", "[::1]"].includes(source.hostname) ||
    !/^[A-Za-z0-9_]+_test$/.test(source.pathname.slice(1)) || /prod(?:uction)?/i.test(source.pathname)) {
    throw new Error("车组合并迁移测试仅允许官方 runner 的本机隔离数据库环境");
  }
  const suffix = randomUUID().replaceAll("-", "");
  const targetUrl = new URL(source); targetUrl.pathname = `/heavy_team_${suffix}_test`;
  const shadowUrl = new URL(source); shadowUrl.pathname = `/heavy_team_${suffix}_shadow_test`;
  const adminUrl = new URL(source); adminUrl.pathname = "/postgres";
  const admin = new Client({ connectionString: adminUrl.toString() });
  const created: string[] = [];
  let target: Client | undefined;
  let directory: string | undefined;
  await admin.connect();
  function run(command: string, args: string[]) {
    const result = spawnSync(command, args, { cwd: process.cwd(), encoding: "utf8", timeout: 90_000, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, DATABASE_URL: targetUrl.toString(), SHADOW_DATABASE_URL: shadowUrl.toString(), NOTIFICATION_DELIVERY_DISABLED: "true", DB_WAIT_MS: "10000" },
    });
    expect(result.error).toBeUndefined();
    expect(result.status, `${command} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`).toBe(0);
  }
  try {
    for (const database of [targetUrl, shadowUrl]) {
      const name = database.pathname.slice(1);
      if (!/^heavy_team_[a-f0-9]{32}(?:_shadow)?_test$/.test(name)) throw new Error("非法迁移测试库名称");
      await admin.query(`CREATE DATABASE "${name}"`);
      created.push(name);
    }
    await mkdir(path.join(process.cwd(), ".tmp"), { recursive: true });
    directory = await mkdtemp(path.join(process.cwd(), ".tmp/heavy-team-migration-"));
    const migrations = path.join(directory, "migrations");
    await mkdir(migrations);
    const sourceMigrations = path.join(process.cwd(), "prisma/migrations");
    for (const entry of await readdir(sourceMigrations, { withFileTypes: true })) {
      if (entry.name === "migration_lock.toml" || (entry.isDirectory() && entry.name < "20261130100000_merge_heavy_team")) {
        await cp(path.join(sourceMigrations, entry.name), path.join(migrations, entry.name), { recursive: true });
      }
    }
    const config = path.join(directory, "prisma.config.ts");
    await writeFile(config, `import { defineConfig } from "prisma/config";\nexport default defineConfig({ schema: ${JSON.stringify(path.join(process.cwd(), "prisma/schema.prisma"))}, migrations: { path: ${JSON.stringify(migrations)} }, datasource: { url: process.env.DATABASE_URL, shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL } });\n`);
    run("npx", ["prisma", "migrate", "deploy", "--config", config]);
    target = new Client({ connectionString: targetUrl.toString() });
    await target.connect();
    const accountIds = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of accountIds) {
      await target.query('INSERT INTO "Account" (id, "updatedAt") VALUES ($1, NOW())', [id]);
    }
    const userId = randomUUID();
    await target.query(`INSERT INTO "User" (id, "openId", name, "accountId") VALUES ($1, $1, '采购人', $2)`, [userId, accountIds[0]]);
    for (const [index, team] of ["英雄", "工程", "步兵"].entries()) {
      await target.query(`INSERT INTO "UserRole" (id, "accountId", "openId", role, team) VALUES ($1, $2, $2, 'TEAM_ADMIN', $3)`, [`role-${index}`, accountIds[index], team]);
      await target.query(`INSERT INTO "PurchaseOrder" (id, "orderNo", "initiatorId", "initiatorName", team, "techGroup", status, "totalPrice", "updatedAt") VALUES ($1, $1, $2, '采购人', $3, '机械', 'COMPLETED', $4, NOW())`, [`order-${index}`, userId, team, (index + 1) * 100.25]);
    }
    await target.query(`INSERT INTO "UserRole" (id, "accountId", "openId", role, team) VALUES ('overlap', $1, $1, 'TEAM_ADMIN', '工程'), ('revoked', $1, $1, 'FINANCE', '英雄')`, [accountIds[0]]);
    await target.query(`UPDATE "UserRole" SET "revokedAt" = '2026-01-01' WHERE id='revoked'`);
    await target.query(`INSERT INTO "PurchaseApproval" (id, "orderId", round, kind, "approverId", "approverName", "techGroups", "approvedAt") VALUES ('approval', 'order-0', 1, 'MANAGEMENT', $1, '原审批人', '机械', NOW())`, [accountIds[0]]);
    await target.query(`INSERT INTO "ProcurementBudgetPool" (id, description, team, "techGroup", period, "budgetAmount", "lastAlertThreshold", "updatedAt") VALUES
      ('hero', '整车', '英雄', '', '2026', 1000, 70, NOW()),
      ('hero-legacy', '整车', '英雄', '机械', '2026', 200, 80, NOW()),
      ('engineer', '整车', '工程', '', '2026', 2000, 90, NOW()),
      ('existing', '整车（原工程）', '重装', '', '2026', 3000, 0, NOW())`);
    await target.query(`INSERT INTO "AccountIdentity" (id, "accountId", provider, "providerSubject", "openId", "updatedAt") VALUES ('identity', $1, 'FEISHU', $1, $1, NOW())`, [accountIds[0]]);
    await target.query(`INSERT INTO "Person" (id, "accountId", "displayName", "updatedAt") VALUES ('person', $1, '迁移管理员', NOW())`, [accountIds[0]]);
    await target.query(`INSERT INTO "SystemRoleAssignment" (id, "accountId", role) VALUES ('admin', $1, 'PROJECT_ADMINISTRATOR')`, [accountIds[0]]);
    await target.query('BEGIN');
    await target.query(`INSERT INTO "Task" (id, title, team, "currentPlanVersionId", "createdByAccountId", "updatedAt") VALUES ('task', '历史任务', '工程', 'plan', $1, NOW())`, [accountIds[0]]);
    await target.query(`INSERT INTO "TaskPlanVersion" (id, "taskId", "versionNo", "createdByAccountId", "updatedAt") VALUES ('plan', 'task', 1, $1, NOW())`, [accountIds[0]]);
    await target.query('COMMIT');
    const orderBefore = (await target.query('SELECT id, status, "totalPrice", "statusEnteredAt" FROM "PurchaseOrder" ORDER BY id')).rows;
    const approvalBefore = (await target.query('SELECT * FROM "PurchaseApproval"')).rows;
    const budgetBefore = (await target.query('SELECT id, "budgetAmount", "lastAlertThreshold" FROM "ProcurementBudgetPool" ORDER BY id')).rows;
    run("npm", ["run", "db:deploy"]);
    run("npm", ["run", "db:deploy"]);
    expect((await target.query(`SELECT "entityId", before, after, source FROM "DomainAuditEvent" WHERE action='TEAM_MERGED' ORDER BY "entityId"`)).rows).toEqual([
      { entityId: "order-0", before: { team: "英雄" }, after: { team: "重装" }, source: "MIGRATION" },
      { entityId: "order-1", before: { team: "工程" }, after: { team: "重装" }, source: "MIGRATION" },
      { entityId: "task", before: { team: "工程" }, after: { team: "重装" }, source: "MIGRATION" },
    ]);
    expect((await target.query('SELECT team, "lockVersion", "currentPlanVersionId", status FROM "Task"')).rows).toEqual([
      { team: "重装", lockVersion: 1, currentPlanVersionId: "plan", status: "DRAFT" },
    ]);
    expect((await target.query('SELECT id, team FROM "PurchaseOrder" ORDER BY id')).rows).toEqual([
      { id: "order-0", team: "重装" }, { id: "order-1", team: "重装" }, { id: "order-2", team: "步兵" },
    ]);
    expect((await target.query('SELECT id, status, "totalPrice", "statusEnteredAt" FROM "PurchaseOrder" ORDER BY id')).rows).toEqual(orderBefore);
    expect((await target.query('SELECT * FROM "PurchaseApproval"')).rows).toEqual(approvalBefore);
    expect((await target.query('SELECT "accountId", team FROM "UserRole" WHERE "revokedAt" IS NULL ORDER BY "accountId"')).rows).toEqual([
      { accountId: accountIds[0], team: "重装" }, { accountId: accountIds[1], team: "重装" }, { accountId: accountIds[2], team: "步兵" },
    ].sort((a, b) => a.accountId.localeCompare(b.accountId)));
    expect((await target.query(`SELECT id, team FROM "UserRole" WHERE id IN ('role-0', 'role-1', 'overlap', 'revoked') AND "revokedAt" IS NOT NULL ORDER BY id`)).rows).toEqual([
      { id: "overlap", team: "工程" }, { id: "revoked", team: "英雄" }, { id: "role-0", team: "英雄" }, { id: "role-1", team: "工程" },
    ]);
    expect((await target.query('SELECT id, "budgetAmount", "lastAlertThreshold" FROM "ProcurementBudgetPool" ORDER BY id')).rows).toEqual(budgetBefore);
    expect((await target.query('SELECT DISTINCT team FROM "ProcurementBudgetPool"')).rows).toEqual([{ team: "重装" }]);
    expect((await target.query(`SELECT SUM("budgetAmount") AS amount FROM "ProcurementBudgetPool" WHERE "techGroup"=''`)).rows).toEqual([{ amount: 6000 }]);
    expect((await target.query(`SELECT description FROM "ProcurementBudgetPool" WHERE id='engineer'`)).rows).toEqual([{ description: "整车（原工程）（原工程）" }]);
    await expect(target.query(`INSERT INTO "UserRole" (id, "accountId", "openId", role, team) VALUES ('invalid', $1, $1, 'TEAM_ADMIN', '英雄')`, [accountIds[2]])).rejects.toMatchObject({ code: "23514" });
    expect((await target.query('SELECT COUNT(*)::int AS count FROM "NotificationOutbox"')).rows).toEqual([{ count: 0 }]);
    run("npx", ["prisma", "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code"]);
    run("npx", ["prisma", "migrate", "diff", "--from-migrations", "prisma/migrations", "--to-schema", "prisma/schema.prisma", "--exit-code"]);
  } finally {
    const failures: unknown[] = [];
    if (target) await target.end().catch((error: unknown) => failures.push(error));
    for (const name of created.reverse()) {
      try {
        await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid <> pg_backend_pid()", [name]);
        await admin.query(`DROP DATABASE "${name}"`);
      } catch (error) { failures.push(error); }
    }
    if (directory) await rm(directory, { recursive: true, force: true }).catch((error: unknown) => failures.push(error));
    await admin.end().catch((error: unknown) => failures.push(error));
    if (failures.length) throw new AggregateError(failures, "车组合并迁移测试隔离资源清理失败");
  }
});
