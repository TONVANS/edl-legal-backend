-- Restrict ConfidentialityLevel to PUBLIC (mobile/general visible) and INTERNAL (admin-only).
-- Any existing CONFIDENTIAL or SECRET documents become INTERNAL so they remain admin-only.

UPDATE "documents"
SET "confidentiality_level" = 'INTERNAL'
WHERE "confidentiality_level"::text IN ('CONFIDENTIAL', 'SECRET');

CREATE TYPE "ConfidentialityLevel_new" AS ENUM ('PUBLIC', 'INTERNAL');
ALTER TABLE "documents" ALTER COLUMN "confidentiality_level" DROP DEFAULT;
ALTER TABLE "documents" ALTER COLUMN "confidentiality_level" TYPE "ConfidentialityLevel_new"
  USING ("confidentiality_level"::text::"ConfidentialityLevel_new");
ALTER TYPE "ConfidentialityLevel" RENAME TO "ConfidentialityLevel_old";
ALTER TYPE "ConfidentialityLevel_new" RENAME TO "ConfidentialityLevel";
DROP TYPE "ConfidentialityLevel_old";
ALTER TABLE "documents" ALTER COLUMN "confidentiality_level" SET DEFAULT 'INTERNAL';
