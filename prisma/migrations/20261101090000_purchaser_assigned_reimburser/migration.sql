-- Historical orders remain unassigned until their purchaser explicitly chooses a person.
ALTER TABLE "PurchaseOrder" ADD COLUMN "reimbursementAccountId" TEXT;
CREATE INDEX "PurchaseOrder_reimbursementAccountId_status_idx" ON "PurchaseOrder"("reimbursementAccountId", "status");
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_reimbursementAccountId_fkey"
  FOREIGN KEY ("reimbursementAccountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
