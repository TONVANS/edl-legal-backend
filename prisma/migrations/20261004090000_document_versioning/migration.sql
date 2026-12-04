-- Document versioning: revisions of a regulation share a series (TOR addendum, 2026-10-04).

-- New status: ຖືກລົບລ້າງ (replaced by a newer published version)
ALTER TYPE "DocumentStatus" ADD VALUE 'SUPERSEDED';

-- Every existing document becomes version 1 of its own series
ALTER TABLE "documents" ADD COLUMN "series_id" UUID;
UPDATE "documents" SET "series_id" = "id";
ALTER TABLE "documents" ALTER COLUMN "series_id" SET NOT NULL;

ALTER TABLE "documents" ADD COLUMN "version_no" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "documents" ADD COLUMN "change_summary" TEXT;

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_version_no_positive_chk" CHECK ("version_no" >= 1);

CREATE UNIQUE INDEX "documents_series_id_version_no_key"
  ON "documents"("series_id", "version_no");

-- At most one in-force (PUBLISHED, not deleted) version per series.
-- Not expressible in schema.prisma; publish relies on it to stay race-free.
CREATE UNIQUE INDEX "documents_one_published_per_series_idx"
  ON "documents"("series_id")
  WHERE "status" = 'PUBLISHED' AND "deleted_at" IS NULL;
