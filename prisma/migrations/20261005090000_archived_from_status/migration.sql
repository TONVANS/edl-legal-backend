-- Unarchive (ນຳອອກຈາກແຟ້ມ): remember the status a document had when it was archived.
-- Existing ARCHIVED rows stay NULL; unarchive then derives the status from the series.
ALTER TABLE "documents" ADD COLUMN "archived_from_status" "DocumentStatus";
