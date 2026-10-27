ALTER TABLE "UserRole" DROP CONSTRAINT IF EXISTS "UserRole_active_scope_check";

ALTER TABLE "UserRole"
  ADD CONSTRAINT "UserRole_active_scope_check"
    CHECK (
      "revokedAt" IS NOT NULL
      OR (
        "accountId" IS NOT NULL
        AND (
          (
            "role" IN ('TEAM_ADMIN', 'FINANCE')
            AND "team" IN ('英雄', '工程', '步兵', '哨兵', '无人机', '飞镖', '雷达', '通用')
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
