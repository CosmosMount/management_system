-- Do not infer receipt of payment from historical reimbursement completion.
ALTER TABLE "PurchaseOrder" ADD COLUMN "receiptConfirmedAt" TIMESTAMPTZ(6);
