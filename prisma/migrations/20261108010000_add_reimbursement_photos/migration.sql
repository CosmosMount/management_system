ALTER TABLE "PurchaseItem"
ADD COLUMN "photoPaths" TEXT NOT NULL DEFAULT '[]';

UPDATE "PurchaseItem"
SET "photoPaths" = json_build_array("photoPath")::text
WHERE "photoPath" IS NOT NULL AND "photoPath" <> '';
