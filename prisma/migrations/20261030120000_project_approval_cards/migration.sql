ALTER TYPE "AuditSource" ADD VALUE 'FEISHU';
CREATE TYPE "ProjectApprovalCommandStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUCCEEDED', 'REJECTED', 'FAILED');

CREATE TABLE "ProjectApprovalCard" (
  "id" TEXT NOT NULL,
  "outboxId" TEXT NOT NULL,
  "recipientAccountId" TEXT NOT NULL,
  "recipientOpenId" TEXT NOT NULL,
  "botKind" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "approvalId" TEXT NOT NULL,
  "reviewRound" INTEGER NOT NULL,
  "taskId" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "cardId" TEXT,
  "messageId" TEXT,
  "receiveId" TEXT NOT NULL DEFAULT '',
  "receiveIdType" TEXT NOT NULL DEFAULT '',
  "sequence" INTEGER NOT NULL DEFAULT 1,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "result" JSONB,
  "notice" TEXT NOT NULL DEFAULT '',
  "sentAt" TIMESTAMPTZ(6),
  "sendStartedAt" TIMESTAMPTZ(6),
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "ProjectApprovalCard_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProjectApprovalCard_cardId_key" ON "ProjectApprovalCard"("cardId");
CREATE UNIQUE INDEX "ProjectApprovalCard_outboxId_recipientAccountId_botKind_key" ON "ProjectApprovalCard"("outboxId", "recipientAccountId", "botKind");
CREATE INDEX "ProjectApprovalCard_kind_approvalId_reviewRound_idx" ON "ProjectApprovalCard"("kind", "approvalId", "reviewRound");

CREATE TABLE "ProjectApprovalCommand" (
  "id" TEXT NOT NULL,
  "requestKey" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "cardRef" TEXT NOT NULL,
  "actorAccountId" TEXT NOT NULL,
  "decision" TEXT NOT NULL,
  "comment" TEXT NOT NULL DEFAULT '',
  "status" "ProjectApprovalCommandStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextRunAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedUntil" TIMESTAMPTZ(6),
  "claimToken" TEXT,
  "lastError" TEXT NOT NULL DEFAULT '',
  "completedAt" TIMESTAMPTZ(6),
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "ProjectApprovalCommand_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectApprovalCommand_cardRef_fkey" FOREIGN KEY ("cardRef") REFERENCES "ProjectApprovalCard"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ProjectApprovalCommand_requestKey_key" ON "ProjectApprovalCommand"("requestKey");
CREATE INDEX "ProjectApprovalCommand_status_nextRunAt_idx" ON "ProjectApprovalCommand"("status", "nextRunAt");
CREATE INDEX "ProjectApprovalCommand_cardRef_idx" ON "ProjectApprovalCommand"("cardRef");
