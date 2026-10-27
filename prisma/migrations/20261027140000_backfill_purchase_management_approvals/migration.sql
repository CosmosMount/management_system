-- Backfill management approver snapshots for orders already awaiting procurement review.
INSERT INTO "PurchaseApproval" ("id", "orderId", "round", "approverId", "approverName", "techGroups", "kind")
SELECT gen_random_uuid(), po."id", po."purchaseApprovalRound", ur."accountId", p."displayName", '', 'MANAGEMENT'::"PurchaseApprovalKind"
FROM "PurchaseOrder" po
JOIN "UserRole" ur ON ur."revokedAt" IS NULL AND ur."role" IN ('TEAM_CAPTAIN', 'PROJECT_MANAGER', 'OPERATIONS_MANAGER') AND ur."accountId" IS NOT NULL
JOIN "Account" a ON a."id" = ur."accountId"
JOIN "Person" p ON p."accountId" = a."id" AND p."status" = 'ACTIVE'
WHERE po."status" = 'MANAGEMENT_REVIEW'
  AND NOT EXISTS (SELECT 1 FROM "PurchaseApproval" pa WHERE pa."orderId" = po."id" AND pa."round" = po."purchaseApprovalRound" AND pa."approverId" = ur."accountId");
