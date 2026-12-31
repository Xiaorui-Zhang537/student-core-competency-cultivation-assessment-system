-- MySQL 8. Apply before deploying readers or writers. Drain old writers first.
-- Never infer a historical revision from the current submission. Keep the column on rollback.
SET @report_revision_ddl = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'ability_reports'
      AND column_name = 'source_submission_count' AND column_type = 'int'
      AND is_nullable = 'YES' AND column_default IS NULL
), 'SELECT 1', 'ALTER TABLE ability_reports ADD COLUMN source_submission_count INT NULL');
PREPARE report_revision_migration FROM @report_revision_ddl;
EXECUTE report_revision_migration;
DEALLOCATE PREPARE report_revision_migration;
