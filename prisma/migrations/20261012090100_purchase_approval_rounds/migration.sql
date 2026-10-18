ALTER TABLE "PurchaseOrder"
  ADD COLUMN "purchaseApprovalRound" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "purchaseApprovedAt" TIMESTAMPTZ(6),
  ADD COLUMN "reimbursementStartedAt" TIMESTAMPTZ(6),
  ADD COLUMN "reimbursementClosedAt" TIMESTAMPTZ(6),
  ADD COLUMN "reimbursementClosedById" TEXT,
  ADD COLUMN "reimbursementClosedReason" TEXT;

CREATE TABLE "PurchaseApproval" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "round" INTEGER NOT NULL,
  "approverId" TEXT NOT NULL,
  "approverName" TEXT NOT NULL,
  "techGroups" TEXT NOT NULL,
  "approvedAt" TIMESTAMPTZ(6),
  "approvedOpenId" TEXT,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PurchaseApproval_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PurchaseApproval_orderId_round_approverId_key"
  ON "PurchaseApproval"("orderId", "round", "approverId");
CREATE INDEX "PurchaseApproval_orderId_round_approvedAt_idx"
  ON "PurchaseApproval"("orderId", "round", "approvedAt");
CREATE INDEX "PurchaseOrder_status_purchaseApprovedAt_idx"
  ON "PurchaseOrder"("status", "purchaseApprovedAt");

ALTER TABLE "PurchaseApproval" ADD CONSTRAINT "PurchaseApproval_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PurchaseApproval" ADD CONSTRAINT "PurchaseApproval_approverId_fkey"
  FOREIGN KEY ("approverId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_reimbursementClosedById_fkey"
  FOREIGN KEY ("reimbursementClosedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Already submitted orders retain their state. Active management rounds receive a
-- snapshot of today's active technical leaders; legacy approval flags remain as history.
UPDATE "PurchaseOrder" SET "purchaseApprovalRound" = 1
WHERE "status" = 'MANAGEMENT_REVIEW';

INSERT INTO "PurchaseApproval" (
  "id", "orderId", "round", "approverId", "approverName", "techGroups",
  "approvedAt", "approvedOpenId"
)
SELECT gen_random_uuid()::text, o."id", 1, leaders."accountId",
  leaders."displayName", leaders."techGroups",
  CASE WHEN o."techGroupApproverAccountId" = leaders."accountId" AND o."techGroupApproved"
    THEN o."updatedAt" ELSE NULL END,
  CASE WHEN o."techGroupApproverAccountId" = leaders."accountId" AND o."techGroupApproved"
    THEN o."techGroupApproverOpenId" ELSE NULL END
FROM "PurchaseOrder" o
CROSS JOIN (
  SELECT r."accountId", p."displayName",
    string_agg(DISTINCT r."techGroup", '、') AS "techGroups"
  FROM "UserRole" r
  JOIN "Person" p ON p."accountId" = r."accountId" AND p."status" = 'ACTIVE'
  WHERE r."role" = 'TECH_GROUP_ADMIN' AND r."revokedAt" IS NULL
    AND r."accountId" IS NOT NULL
  GROUP BY r."accountId", p."displayName"
) leaders
WHERE o."status" = 'MANAGEMENT_REVIEW';
