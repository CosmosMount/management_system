BEGIN;

LOCK TABLE "PurchaseOrder", "Task", "UserRole", "ProcurementBudgetPool" IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE "UserRole" DROP CONSTRAINT "UserRole_active_scope_check";

-- Preserve original grants as history; consolidate overlapping active grants per account.
WITH retired AS (
  UPDATE "UserRole"
  SET "revokedAt" = CURRENT_TIMESTAMP
  WHERE team IN ('英雄', '工程') AND "revokedAt" IS NULL
  RETURNING *
), grants AS (
  SELECT DISTINCT ON ("accountId", role, "techGroup") *
  FROM retired
  ORDER BY "accountId", role, "techGroup", "createdAt", id
)
INSERT INTO "UserRole" (id, "accountId", "openId", role, team, "techGroup", "grantedByAccountId", "createdAt")
SELECT gen_random_uuid()::text, "accountId", "openId", role, '重装', "techGroup", "grantedByAccountId", CURRENT_TIMESTAMP
FROM grants
ON CONFLICT ("accountId", role, team, "techGroup") WHERE "revokedAt" IS NULL DO NOTHING;

INSERT INTO "DomainAuditEvent" (id, action, "entityType", "entityId", before, after, reason, source)
SELECT 'migration:heavy-team:order:' || id, 'TEAM_MERGED', 'PurchaseOrder', id,
       jsonb_build_object('team', team), jsonb_build_object('team', '重装'),
       '英雄与工程合并为重装', 'MIGRATION'
FROM "PurchaseOrder" WHERE team IN ('英雄', '工程');

INSERT INTO "DomainAuditEvent" (id, action, "entityType", "entityId", "taskId", before, after, reason, source)
SELECT 'migration:heavy-team:task:' || id, 'TEAM_MERGED', 'Task', id, id,
       jsonb_build_object('team', team), jsonb_build_object('team', '重装'),
       '英雄与工程合并为重装', 'MIGRATION'
FROM "Task" WHERE team IN ('英雄', '工程');

UPDATE "PurchaseOrder"
SET team = '重装', "updatedAt" = CURRENT_TIMESTAMP
WHERE team IN ('英雄', '工程');

UPDATE "Task"
SET team = '重装', "updatedAt" = CURRENT_TIMESTAMP, "lockVersion" = "lockVersion" + 1
WHERE team IN ('英雄', '工程');

-- Keep each source project's rows and alert history, including legacy technical-group rows.
-- Distinct project names prevent a canonical row from hiding another source team's budget.
DO $$
DECLARE
  source RECORD;
  target_description TEXT;
BEGIN
  FOR source IN
    SELECT DISTINCT team, description, period
    FROM "ProcurementBudgetPool"
    WHERE team IN ('英雄', '工程')
    ORDER BY team, description, period
  LOOP
    target_description := source.description || '（原' || source.team || '）';
    WHILE EXISTS (
      SELECT 1 FROM "ProcurementBudgetPool"
      WHERE team = '重装' AND description = target_description AND period = source.period
    ) LOOP
      target_description := target_description || '（原' || source.team || '）';
    END LOOP;
    UPDATE "ProcurementBudgetPool"
    SET team = '重装', description = target_description, "updatedAt" = CURRENT_TIMESTAMP
    WHERE team = source.team AND description = source.description AND period = source.period;
  END LOOP;
END $$;

ALTER TABLE "UserRole"
  ADD CONSTRAINT "UserRole_active_scope_check"
    CHECK (
      "revokedAt" IS NOT NULL
      OR (
        "accountId" IS NOT NULL
        AND (
          (
            "role" IN ('TEAM_ADMIN', 'FINANCE')
            AND "team" IN ('重装', '步兵', '哨兵', '无人机', '飞镖', '雷达', '通用')
            AND "techGroup" = ''
          )
          OR (
            "role" IN ('TECH_GROUP_ADMIN', 'TEACHER')
            AND "team" = ''
            AND "techGroup" IN ('机械', '硬件', '电控', '算法', '宣运', '通用')
          )
          OR (
            "role" IN ('TEAM_CAPTAIN', 'PROJECT_MANAGER', 'OPERATIONS_MANAGER')
            AND "team" = ''
            AND "techGroup" = ''
          )
        )
      )
    );

COMMIT;
