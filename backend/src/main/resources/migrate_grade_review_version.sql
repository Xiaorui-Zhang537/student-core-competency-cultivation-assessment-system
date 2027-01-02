-- MySQL 8. Apply before switching writers. NULL means no verified revision.
-- Never backfill from the latest submission. Keep the column on application rollback.
SET @grade_review_ddl = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'grades'
      AND column_name = 'reviewed_submission_count' AND data_type = 'int'
      AND is_nullable = 'YES' AND column_default IS NULL
), 'SELECT 1', 'ALTER TABLE grades ADD COLUMN reviewed_submission_count INT NULL');
PREPARE grade_review_migration FROM @grade_review_ddl;
EXECUTE grade_review_migration;
DEALLOCATE PREPARE grade_review_migration;
