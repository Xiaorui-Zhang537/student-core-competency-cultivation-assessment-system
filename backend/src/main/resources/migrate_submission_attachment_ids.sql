-- MySQL 8. Apply before upgrading writers. Leave historical selections unknown.
-- Retain the nullable column when rolling back. Drain old writers before enabling new ones.
SET @submission_files_ddl = IF(EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'submissions'
      AND column_name = 'attachment_ids' AND data_type = 'text' AND is_nullable = 'YES'
), 'SELECT 1', 'ALTER TABLE submissions ADD COLUMN attachment_ids TEXT NULL');
PREPARE submission_files_migration FROM @submission_files_ddl;
EXECUTE submission_files_migration;
DEALLOCATE PREPARE submission_files_migration;
