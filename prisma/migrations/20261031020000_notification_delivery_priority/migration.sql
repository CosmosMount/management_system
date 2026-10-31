ALTER TABLE "NotificationOutbox" ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "NotificationOutbox_channel_status_priority_createdAt_idx"
ON "NotificationOutbox"("channel", "status", "priority" DESC, "createdAt");
