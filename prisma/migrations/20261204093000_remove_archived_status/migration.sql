-- Remove ARCHIVED status and archived_from_status column.
-- Restore existing ARCHIVED rows from archived_from_status (PUBLISHED or SUPERSEDED; NULL -> DRAFT),
-- ensuring at most one non-deleted PUBLISHED row remains per series.

WITH ranked_published_restore AS (
  SELECT
    d."id",
    ROW_NUMBER() OVER (PARTITION BY d."series_id" ORDER BY d."version_no" DESC) AS rn,
    EXISTS (
      SELECT 1
      FROM "documents" p
      WHERE p."series_id" = d."series_id"
        AND p."status" = 'PUBLISHED'
        AND p."deleted_at" IS NULL
    ) AS has_published
  FROM "documents" d
  WHERE d."status" = 'ARCHIVED'
    AND d."archived_from_status" = 'PUBLISHED'
    AND d."deleted_at" IS NULL
)
UPDATE "documents" d
SET "status" = CASE
  WHEN r.rn = 1 AND NOT r.has_published THEN 'PUBLISHED'::"DocumentStatus"
  ELSE 'SUPERSEDED'::"DocumentStatus"
END
FROM ranked_published_restore r
WHERE d."id" = r."id";

UPDATE "documents"
SET "status" = 'PUBLISHED'::"DocumentStatus"
WHERE "status" = 'ARCHIVED'
  AND "archived_from_status" = 'PUBLISHED'
  AND "deleted_at" IS NOT NULL;

UPDATE "documents"
SET "status" = 'SUPERSEDED'::"DocumentStatus"
WHERE "status" = 'ARCHIVED'
  AND "archived_from_status" = 'SUPERSEDED';

UPDATE "documents"
SET "status" = 'DRAFT'::"DocumentStatus"
WHERE "status" = 'ARCHIVED';

ALTER TABLE "documents" DROP COLUMN "archived_from_status";

-- Partial index predicate references `status`, so drop and recreate it around the enum swap.
DROP INDEX "documents_one_published_per_series_idx";

CREATE TYPE "DocumentStatus_new" AS ENUM ('DRAFT', 'PUBLISHED', 'SUPERSEDED');
ALTER TABLE "documents" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "documents" ALTER COLUMN "status" TYPE "DocumentStatus_new"
  USING ("status"::text::"DocumentStatus_new");
ALTER TYPE "DocumentStatus" RENAME TO "DocumentStatus_old";
ALTER TYPE "DocumentStatus_new" RENAME TO "DocumentStatus";
DROP TYPE "DocumentStatus_old";
ALTER TABLE "documents" ALTER COLUMN "status" SET DEFAULT 'DRAFT';

CREATE UNIQUE INDEX "documents_one_published_per_series_idx"
  ON "documents"("series_id")
  WHERE "status" = 'PUBLISHED' AND "deleted_at" IS NULL;
