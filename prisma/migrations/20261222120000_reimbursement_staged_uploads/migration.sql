ALTER TABLE "FileAsset"
ADD COLUMN "stagingPurpose" TEXT,
ADD COLUMN "stagingClientId" TEXT,
ADD COLUMN "stagingExpiresAt" TIMESTAMP(3);

CREATE INDEX "FileAsset_kind_stagingExpiresAt_idx"
ON "FileAsset"("kind", "stagingExpiresAt");

CREATE UNIQUE INDEX "FileAsset_staging_owner_order_client_key"
ON "FileAsset"("ownerOpenId", "orderId", "stagingClientId");
