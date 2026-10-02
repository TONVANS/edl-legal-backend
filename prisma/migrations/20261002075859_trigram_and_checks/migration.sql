-- Database must be created with a UTF-8 LC_CTYPE (see TOR 2.2). Verify before running:
--   SELECT datcollate, datctype FROM pg_database WHERE datname = current_database();

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS documents_title_trgm_idx
  ON documents USING GIN (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS documents_number_trgm_idx
  ON documents USING GIN (document_number gin_trgm_ops);
CREATE INDEX IF NOT EXISTS documents_summary_trgm_idx
  ON documents USING GIN (summary gin_trgm_ops);

-- Exactly one actor per audit row
ALTER TABLE document_logs
  ADD CONSTRAINT document_logs_single_actor_chk
  CHECK (num_nonnulls(employee_id, admin_id) = 1);
