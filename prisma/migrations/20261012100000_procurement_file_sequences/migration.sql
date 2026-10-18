CREATE TABLE "ProcurementFileSequence" (
  "orderId" TEXT NOT NULL,
  "fileType" TEXT NOT NULL,
  "lastNumber" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "ProcurementFileSequence_pkey" PRIMARY KEY ("orderId", "fileType")
);
